const express = require('express');
const cors = require('cors');
const path = require('path');
const crypto = require('crypto');
const { google } = require('googleapis');
const mongoose = require('mongoose');
const stream = require('stream');
require('dotenv').config();

const connectDB = require('./src/config/db'); // Database connection config

// Import Routes
const requestRoutes = require('./src/routes/requestRoutes');
const teamRoutes = require('./src/routes/teamRoutes');
const dbRoutes = require('./src/routes/dbRoutes'); // Optional: for DB stats and clearing
const pushRoutes = require('./src/routes/pushRoutes');

const app = express();

// Middleware
app.use(express.json({ limit: '50mb' }));

const allowedOrigins = [
  'http://localhost:5173',
  'http://127.0.0.1:4173',
  'https://indus-school-hostel-git-main-managerhostel80-arch.vercel.app',
  'https://indus-school-hostel-git-master-managerhostel80-arch.vercel.app',
  'https://indus-school-hostel.vercel.app',
];

app.use(cors({
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true);
    } else {
      callback(new Error('Not allowed by CORS'));
    }
  },
  credentials: true,
}));

// Serve uploaded static files publicly
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// Basic Test Route
app.get('/', (req, res) => {
  res.json({ message: 'Welcome to Indus Hostel Maintenance API' });
});

// ==========================================
// GOOGLE DRIVE BACKUP & RESTORE SYSTEM
// ==========================================
const normalizePrivateKey = value => value
  .trim()
  .replace(/^["']|["']$/g, '')
  .replace(/\\n/g, '\n')
  .replace(/\r\n?/g, '\n');

const parseServiceAccount = value => {
  const cleanValue = value.trim();
  let credentials;

  if (cleanValue.startsWith('{')) {
    credentials = JSON.parse(cleanValue);
  } else {
    const base64Value = cleanValue.replace(/\s/g, '').replace(/-/g, '+').replace(/_/g, '/');
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(base64Value) || base64Value.replace(/=+$/, '').length % 4 === 1) {
      throw new Error('Invalid service-account JSON encoding.');
    }

    const decoded = Buffer.from(base64Value, 'base64');
    if (decoded.toString('base64').replace(/=+$/, '') !== base64Value.replace(/=+$/, '')) {
      throw new Error('Invalid service-account JSON encoding.');
    }
    credentials = JSON.parse(decoded.toString('utf8'));
  }

  if (!credentials || typeof credentials.client_email !== 'string' || typeof credentials.private_key !== 'string') {
    throw new Error('Service-account JSON must include client_email and private_key.');
  }

  return {
    client_email: credentials.client_email,
    private_key: normalizePrivateKey(credentials.private_key)
  };
};

const getDriveClient = () => {
  const encodedCredentials = process.env.GOOGLE_SERVICE_ACCOUNT_JSON_BASE64;
  const serviceAccountEmail = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const serviceAccountPrivateKey = process.env.GOOGLE_PRIVATE_KEY;
  const hasSeparateCredentials = Boolean(serviceAccountEmail && serviceAccountPrivateKey);
  let credentials;

  if (encodedCredentials) {
    try {
      credentials = parseServiceAccount(encodedCredentials);
      crypto.createPrivateKey(credentials.private_key);
    } catch (error) {
      throw new Error(`Invalid GOOGLE_SERVICE_ACCOUNT_JSON_BASE64 or private key: ${error.message}`);
    }
  }

  if (!credentials && hasSeparateCredentials) {
    credentials = {
      client_email: serviceAccountEmail,
      private_key: normalizePrivateKey(serviceAccountPrivateKey)
    };
  }

  if (!credentials || !process.env.GOOGLE_DRIVE_FOLDER_ID) {
    throw new Error('Google Drive backup is not configured on the server.');
  }

  try {
    crypto.createPrivateKey(credentials.private_key);
  } catch {
    throw new Error('GOOGLE_PRIVATE_KEY must be the complete Google service-account PEM private key, including its BEGIN/END lines. Do not use the VAPID key.');
  }

  const auth = new google.auth.GoogleAuth({
    credentials,
    scopes: [
      'https://www.googleapis.com/auth/drive.file',
      'https://www.googleapis.com/auth/drive.readonly',
    ],
  });

  return google.drive({ version: 'v3', auth });
};

// 1. Export / Backup Database to Google Drive
app.post('/api/backup/export-gdrive', async (req, res) => {
  try {
    const key = req.headers['x-backup-key'];
    if (key !== process.env.DB_BACKUP_KEY) {
      return res.status(401).json({ success: false, error: 'Unauthorized: Invalid DB_BACKUP_KEY' });
    }

    const drive = getDriveClient();
    const collections = await mongoose.connection.db.collections();
    const backupData = {};
    for (let collection of collections) {
      backupData[collection.collectionName] = await collection.find({}).toArray();
    }

    const jsonString = JSON.stringify(backupData, null, 2);
    const fileName = `hostel360-backup-${Date.now()}.json`;

    const bufferStream = new stream.PassThrough();
    bufferStream.end(Buffer.from(jsonString, 'utf-8'));

    const response = await drive.files.create({
      requestBody: {
        name: fileName,
        parents: [process.env.GOOGLE_DRIVE_FOLDER_ID],
      },
      media: {
        mimeType: 'application/json',
        body: bufferStream,
      },
    });

    res.status(200).json({ success: true, message: 'Backed up to Google Drive successfully!', fileId: response.data.id });
  } catch (error) {
    console.error('Drive export error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// 2. List Backups from Google Drive Folder
app.get('/api/backup/list-gdrive', async (req, res) => {
  try {
    const key = req.headers['x-backup-key'];
    if (key !== process.env.DB_BACKUP_KEY) {
      return res.status(401).json({ success: false, error: 'Unauthorized: Invalid DB_BACKUP_KEY' });
    }

    const drive = getDriveClient();
    const response = await drive.files.list({
      q: `'${process.env.GOOGLE_DRIVE_FOLDER_ID}' in parents and mimeType='application/json' and trashed=false`,
      fields: 'files(id, name, createdTime)',
      orderBy: 'createdTime desc',
    });

    res.status(200).json({ success: true, files: response.data.files });
  } catch (error) {
    console.error('Drive list error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// 3. Import / Restore Database from Google Drive File
app.post('/api/backup/import-gdrive', async (req, res) => {
  try {
    const key = req.headers['x-backup-key'];
    if (key !== process.env.DB_BACKUP_KEY) {
      return res.status(401).json({ success: false, error: 'Unauthorized: Invalid DB_BACKUP_KEY' });
    }

    const { fileId } = req.body;
    if (!fileId) {
      return res.status(400).json({ success: false, error: 'File ID is required' });
    }

    const drive = getDriveClient();
    const fileResponse = await drive.files.get(
      { fileId: fileId, alt: 'media' },
      { responseType: 'json' }
    );

    const backupData = fileResponse.data;

    for (const [collectionName, documents] of Object.entries(backupData)) {
      const collection = mongoose.connection.db.collection(collectionName);
      await collection.deleteMany({});
      if (documents.length > 0) {
        await collection.insertMany(documents);
      }
    }

    res.status(200).json({ success: true, message: 'Database successfully restored from Google Drive!' });
  } catch (error) {
    console.error('Drive import error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Safety helper to ensure Express always receives a valid middleware function
const getRouter = (routeModule, name) => {
  if (typeof routeModule === 'function') return routeModule;
  if (routeModule && typeof routeModule.router === 'function') return routeModule.router;
  throw new Error(`CRITICAL: Route module '${name}' did not export a valid router function. Check module.exports in that file.`);
};

// API Routes (Safely wrapped)
app.use('/api/requests', getRouter(requestRoutes, 'requestRoutes'));
app.use('/api/team', getRouter(teamRoutes, 'teamRoutes'));
app.use('/api/db', getRouter(dbRoutes, 'dbRoutes'));
app.use('/api/push', getRouter(pushRoutes, 'pushRoutes'));

app.use('/api', (req, res) => {
  res.status(404).json({
    success: false,
    error: `API endpoint not found: ${req.method} ${req.originalUrl}. Make sure the latest backend version is deployed.`
  });
});

// Global Error Handler Middleware
app.use((err, req, res, next) => {
  console.error('Unhandled server error:', err.stack);
  if (res.headersSent) {
    return next(err);
  }

  res.status(500).json({ success: false, error: 'Internal server error' });
});

const PORT = Number(process.env.PORT) || 5000;
app.listen(PORT, '0.0.0.0', () => {
  console.log(`Server listening on 0.0.0.0:${PORT}`);
  connectDB().then(() => {
    dbRoutes.startMonthlyBackupScheduler();
  }).catch(error => {
    console.error('MongoDB connection failed; database-backed requests may fail:', error.message);
  });
});