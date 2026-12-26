const express = require('express');
const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const { Readable } = require('stream');
const { google } = require('googleapis');
const router = express.Router();
const MaintenanceRequest = require('../models/Request');
const MaintenanceTeam = require('../models/MaintenanceTeam');
const PushSubscription = require('../models/PushSubscription');
const { resolveServiceAccountCredentials } = require('../utils/googleServiceAccount');

const BACKUP_FORMAT = 'indus-hostel-maintenance-backup';
const GROUP_BACKUP_FORMAT = 'indus-hostel-maintenance-group-backup';
const DRIVE_BACKUP_PREFIX = 'hostel-maintenance-backup-';
const MONTHLY_BACKUP_PREFIX = 'hostel-maintenance-';
const MAX_BACKUP_SIZE = 50 * 1024 * 1024;
const BACKUP_GROUPS = ['School', 'Hostel'];
const LOCAL_BACKUP_DIRECTORY = path.resolve(
  __dirname,
  '..',
  '..',
  process.env.DB_BACKUP_DIRECTORY || 'backups'
);
const backupModels = {
  requests: MaintenanceRequest,
  teamMembers: MaintenanceTeam,
  pushSubscriptions: PushSubscription
};

const requireBackupKey = (req, res, next) => {
  const configuredKey = process.env.DB_BACKUP_KEY;
  if (!configuredKey || configuredKey.length < 32) {
    return res.status(503).json({ success: false, error: 'Database backup requires a server key of at least 32 characters.' });
  }

  const suppliedKey = req.get('x-backup-key');
  if (!suppliedKey) {
    return res.status(401).json({ success: false, error: 'A valid backup key is required.' });
  }

  const configuredBuffer = Buffer.from(configuredKey);
  const suppliedBuffer = Buffer.from(suppliedKey);
  if (configuredBuffer.length !== suppliedBuffer.length || !crypto.timingSafeEqual(configuredBuffer, suppliedBuffer)) {
    return res.status(401).json({ success: false, error: 'A valid backup key is required.' });
  }

  return next();
};

const validateBackup = async backup => {
  if (!backup || backup.format !== BACKUP_FORMAT || backup.version !== 1 || !backup.collections) {
    throw new Error('This is not a supported Hostel Maintenance backup.');
  }

  for (const [collectionName, Model] of Object.entries(backupModels)) {
    const records = backup.collections[collectionName];
    if (!Array.isArray(records)) {
      throw new Error(`Backup is missing the "${collectionName}" collection.`);
    }

    const uniqueFields = collectionName === 'requests'
      ? ['_id', 'requestId']
      : collectionName === 'pushSubscriptions'
        ? ['_id', 'endpoint']
        : ['_id'];

    for (const field of uniqueFields) {
      const values = new Set();
      for (const record of records) {
        if (!record || typeof record !== 'object' || Array.isArray(record)) {
          throw new Error(`The "${collectionName}" collection contains an invalid record.`);
        }
        const value = record[field];
        if (value !== undefined && value !== null) {
          const normalizedValue = String(value);
          if (values.has(normalizedValue)) {
            throw new Error(`The "${collectionName}" collection contains duplicate ${field} values.`);
          }
          values.add(normalizedValue);
        }
      }
    }

    for (const record of records) {
      await new Model(record).validate();
    }
  }
};

const createBackup = async () => {
  const [requests, teamMembers, pushSubscriptions] = await Promise.all([
    MaintenanceRequest.find().lean(),
    MaintenanceTeam.find().lean(),
    PushSubscription.find().lean()
  ]);
  const exportedAt = new Date();
  return {
    format: BACKUP_FORMAT,
    version: 1,
    exportedAt: exportedAt.toISOString(),
    collections: { requests, teamMembers, pushSubscriptions }
  };
};

const groupRequestFilter = categoryGroup => categoryGroup === 'School'
  ? {
    $or: [
      { categoryGroup: 'School' },
      { categoryGroup: { $exists: false }, category: 'School' }
    ]
  }
  : {
    $or: [
      { categoryGroup: 'Hostel' },
      { categoryGroup: { $exists: false }, category: { $ne: 'School' } }
    ]
  };

const monthlyBackupFilename = (categoryGroup, month) =>
  `${MONTHLY_BACKUP_PREFIX}${categoryGroup.toLowerCase()}-monthly-${month}.json`;

const getCurrentBackupMonth = () => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit'
  }).formatToParts(new Date());
  const year = parts.find(part => part.type === 'year')?.value;
  const month = parts.find(part => part.type === 'month')?.value;
  return `${year}-${month}`;
};

const getMonthlyBackupPath = (categoryGroup, month) => {
  if (!BACKUP_GROUPS.includes(categoryGroup) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    return null;
  }
  return path.join(LOCAL_BACKUP_DIRECTORY, monthlyBackupFilename(categoryGroup, month));
};

const createGroupBackup = async categoryGroup => {
  const requests = await MaintenanceRequest.find(groupRequestFilter(categoryGroup)).lean();
  return {
    format: GROUP_BACKUP_FORMAT,
    version: 1,
    categoryGroup,
    exportedAt: new Date().toISOString(),
    requests: requests.map(request => ({
      ...request,
      categoryGroup: request.categoryGroup || categoryGroup
    }))
  };
};

const validateGroupBackup = async (backup, expectedGroup) => {
  if (
    !backup ||
    backup.format !== GROUP_BACKUP_FORMAT ||
    backup.version !== 1 ||
    backup.categoryGroup !== expectedGroup ||
    !Array.isArray(backup.requests)
  ) {
    throw new Error(`This is not a valid ${expectedGroup} monthly backup.`);
  }

  const requestIds = new Set();
  const documentIds = new Set();
  for (const record of backup.requests) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      throw new Error('The backup contains an invalid request.');
    }
    const recordGroup = record.categoryGroup || (record.category === 'School' ? 'School' : 'Hostel');
    if (recordGroup !== expectedGroup) {
      throw new Error(`The backup contains a request outside the ${expectedGroup} category.`);
    }
    for (const [field, values] of [['requestId', requestIds], ['_id', documentIds]]) {
      if (record[field] === undefined || record[field] === null) continue;
      const value = String(record[field]);
      if (values.has(value)) {
        throw new Error(`The backup contains duplicate ${field} values.`);
      }
      values.add(value);
    }
    await new MaintenanceRequest(record).validate();
  }
};

const ensureMonthlyGroupBackup = async (categoryGroup, month) => {
  const backupPath = getMonthlyBackupPath(categoryGroup, month);
  if (!backupPath) throw new Error('A valid category and month are required for a monthly backup.');

  try {
    const existingBackup = JSON.parse(await fs.readFile(backupPath, 'utf8'));
    await validateGroupBackup(existingBackup, categoryGroup);
    return {
      categoryGroup,
      month,
      filename: path.basename(backupPath),
      createdAt: existingBackup.exportedAt,
      alreadyExists: true
    };
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const backup = await createGroupBackup(categoryGroup);
  const temporaryPath = `${backupPath}.${process.pid}.${Date.now()}.tmp`;
  try {
    await fs.writeFile(temporaryPath, `${JSON.stringify(backup, null, 2)}\n`, {
      encoding: 'utf8',
      flag: 'wx',
      mode: 0o600
    });
    await fs.rename(temporaryPath, backupPath);
  } catch (error) {
    try {
      await fs.unlink(temporaryPath);
    } catch (cleanupError) {
      if (cleanupError.code !== 'ENOENT') {
        console.error('Could not remove temporary monthly backup file:', cleanupError);
      }
    }
    throw error;
  }

  return {
    categoryGroup,
    month,
    filename: path.basename(backupPath),
    createdAt: backup.exportedAt,
    alreadyExists: false
  };
};

const createMonthlyGroupBackups = async () => {
  await fs.mkdir(LOCAL_BACKUP_DIRECTORY, { recursive: true });
  const month = getCurrentBackupMonth();
  return Promise.all(BACKUP_GROUPS.map(categoryGroup => ensureMonthlyGroupBackup(categoryGroup, month)));
};

const listMonthlyGroupBackups = async () => {
  await fs.mkdir(LOCAL_BACKUP_DIRECTORY, { recursive: true });
  const filenames = await fs.readdir(LOCAL_BACKUP_DIRECTORY);
  const backups = await Promise.all(filenames.map(async filename => {
    const match = filename.match(/^hostel-maintenance-(school|hostel)-monthly-(\d{4}-(?:0[1-9]|1[0-2]))\.json$/);
    if (!match) return null;
    const stats = await fs.stat(path.join(LOCAL_BACKUP_DIRECTORY, filename));
    return {
      categoryGroup: match[1] === 'school' ? 'School' : 'Hostel',
      month: match[2],
      filename,
      size: stats.size,
      createdAt: stats.mtime.toISOString()
    };
  }));
  return backups
    .filter(Boolean)
    .sort((left, right) => right.month.localeCompare(left.month) || left.categoryGroup.localeCompare(right.categoryGroup));
};


const getGoogleDrive = () => {
  const folderId = process.env.GOOGLE_DRIVE_FOLDER_ID;

  if (!folderId) {
    throw new Error('Google Drive is missing the GOOGLE_DRIVE_FOLDER_ID setting on the server.');
  }
  const credentials = resolveServiceAccountCredentials({
    encodedCredentials: process.env.GOOGLE_SERVICE_ACCOUNT_JSON_BASE64,
    serviceAccountEmail: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
    serviceAccountPrivateKey: process.env.GOOGLE_PRIVATE_KEY
  });

  const auth = new google.auth.GoogleAuth({
    credentials,
    scopes: ['https://www.googleapis.com/auth/drive']
  });
  return { drive: google.drive({ version: 'v3', auth }), folderId };
};

const createDriveBackup = async monthly => {
  const { drive, folderId } = getGoogleDrive();
  const exportedAt = new Date();
  const month = exportedAt.toISOString().slice(0, 7);
  const filename = monthly
    ? `${DRIVE_BACKUP_PREFIX}monthly-${month}.json`
    : `${DRIVE_BACKUP_PREFIX}${exportedAt.toISOString().replace(/[:.]/g, '-')}.json`;

  if (monthly) {
    const escapedFolderId = folderId.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const existing = await drive.files.list({
      q: `'${escapedFolderId}' in parents and name = '${filename}' and trashed = false`,
      fields: 'files(id)',
      pageSize: 1,
      includeItemsFromAllDrives: true,
      supportsAllDrives: true
    });
    if (existing.data.files?.length) {
      return { alreadyExists: true, backup: existing.data.files[0] };
    }
  }

  const backup = await createBackup();
  const created = await drive.files.create({
    requestBody: {
      name: filename,
      mimeType: 'application/json',
      parents: [folderId]
    },
    media: {
      mimeType: 'application/json',
      body: Readable.from(Buffer.from(JSON.stringify(backup)))
    },
    fields: 'id,name,createdTime',
    supportsAllDrives: true
  });
  return { alreadyExists: false, backup: created.data };
};

const startMonthlyBackupScheduler = () => {
  const run = async () => {
    let shouldRunNextMonth = false;
    try {
      const backups = await createMonthlyGroupBackups();
      backups.forEach(backup => {
        console.log(
          `Monthly ${backup.categoryGroup} backup ${backup.alreadyExists ? 'already exists' : 'saved'} for ${backup.month}:`,
          path.join(LOCAL_BACKUP_DIRECTORY, backup.filename)
        );
      });
      shouldRunNextMonth = true;
    } catch (error) {
      console.error('Monthly local database backup failed:', error);
    }

    if (process.env.RENDER && !process.env.DB_BACKUP_DIRECTORY) {
      console.warn('Render uses ephemeral storage by default. Set DB_BACKUP_DIRECTORY to a persistent disk mount path to retain monthly backups after restarts.');
    }

    if (shouldRunNextMonth) {
      const now = new Date();
      const nextRun = new Date(Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth() + 1,
        1,
        2
      ));
      setTimeout(run, Math.max(1000, nextRun.getTime() - Date.now()));
    } else {
      setTimeout(run, 24 * 60 * 60 * 1000);
    }
  };

  console.log('Monthly local database backups directory:', LOCAL_BACKUP_DIRECTORY);
  run();
};

const replaceCollection = async (Model, records) => {
  await Model.deleteMany({});
  if (records.length > 0) {
    await Model.insertMany(records, { ordered: true });
  }
};

const restoreDatabaseBackup = async backup => {
  try {
    await validateBackup(backup);
  } catch (err) {
    return { status: 400, body: { success: false, error: err.message || 'This backup is not valid.' } };
  }

  const previousData = {};
  try {
    for (const [collectionName, Model] of Object.entries(backupModels)) {
      previousData[collectionName] = await Model.find().lean();
    }
  } catch {
    return { status: 500, body: { success: false, error: 'Could not read the current database before restoring.' } };
  }

  try {
    for (const [collectionName, Model] of Object.entries(backupModels)) {
      await replaceCollection(Model, backup.collections[collectionName]);
    }
  } catch (restoreError) {
    try {
      for (const [collectionName, Model] of Object.entries(backupModels)) {
        await replaceCollection(Model, previousData[collectionName]);
      }
    } catch (rollbackError) {
      console.error('Database restore failed and rollback was incomplete:', rollbackError);
      return {
        status: 500,
        body: {
          success: false,
          error: 'Restore failed and the previous database could not be fully recovered. Check the server logs immediately.'
        }
      };
    }
    console.error('Database restore failed; the previous data was restored:', restoreError);
    return { status: 500, body: { success: false, error: 'Restore failed. The previous database data was restored.' } };
  }

  return {
    status: 200,
    body: {
      success: true,
      message: 'Backup restored successfully.',
      stats: {
        requests: backup.collections.requests.length,
        teamMembers: backup.collections.teamMembers.length,
        pushSubscriptions: backup.collections.pushSubscriptions.length
      }
    }
  };
};

// GET database stats (total requests and team members count)
const restoreGroupBackup = async (backup, categoryGroup) => {
  try {
    await validateGroupBackup(backup, categoryGroup);
  } catch (error) {
    return { status: 400, body: { success: false, error: error.message || 'This group backup is not valid.' } };
  }

  const filter = groupRequestFilter(categoryGroup);
  let previousRequests;
  try {
    previousRequests = await MaintenanceRequest.find(filter).lean();
  } catch {
    return { status: 500, body: { success: false, error: 'Could not read existing requests before restoring.' } };
  }

  try {
    await MaintenanceRequest.deleteMany(filter);
    if (backup.requests.length > 0) {
      await MaintenanceRequest.insertMany(
        backup.requests.map(request => ({
          ...request,
          categoryGroup: request.categoryGroup || categoryGroup
        })),
        { ordered: true }
      );
    }
  } catch (restoreError) {
    try {
      await MaintenanceRequest.deleteMany(filter);
      if (previousRequests.length > 0) {
        await MaintenanceRequest.insertMany(previousRequests, { ordered: true });
      }
    } catch (rollbackError) {
      console.error(`${categoryGroup} backup restore failed and rollback was incomplete:`, rollbackError);
      return {
        status: 500,
        body: {
          success: false,
          error: 'Restore failed and previous requests could not be fully recovered. Check the server logs immediately.'
        }
      };
    }
    console.error(`${categoryGroup} backup restore failed; previous requests were restored:`, restoreError);
    return { status: 500, body: { success: false, error: 'Restore failed. Previous requests were restored.' } };
  }

  return {
    status: 200,
    body: {
      success: true,
      message: `${categoryGroup} backup restored successfully.`,
      stats: { requests: backup.requests.length }
    }
  };
};


router.get('/stats', async (req, res) => {
  try {
    const requestsCount = await MaintenanceRequest.countDocuments();
    const teamCount = await MaintenanceTeam.countDocuments();
    
    res.json({
      success: true,
      stats: {
        requests: requestsCount,
        teamMembers: teamCount
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Download a complete JSON backup of the application collections.
router.get('/backup', requireBackupKey, async (req, res) => {
  try {
    const backup = await createBackup();
    const exportedAt = new Date();
    const filename = `hostel-maintenance-backup-${exportedAt.toISOString().replace(/[:.]/g, '-')}.json`;

    res.set({
      'Cache-Control': 'no-store',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Access-Control-Expose-Headers': 'Content-Disposition'
    });
    res.json(backup);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Replace application data with a validated backup.
router.get('/backup/monthly', requireBackupKey, async (req, res) => {
  try {
    const backups = await listMonthlyGroupBackups();
    return res.json({ success: true, backups });
  } catch (error) {
    console.error('Could not list monthly local backups:', error);
    return res.status(500).json({ success: false, error: 'Could not list monthly local backups.' });
  }
});

router.post('/backup/monthly/create', requireBackupKey, async (req, res) => {
  try {
    await createMonthlyGroupBackups();
    const backups = await listMonthlyGroupBackups();
    return res.json({
      success: true,
      message: 'Current-month School and Hostel backups are ready on the server disk.',
      backups
    });
  } catch (error) {
    console.error('Could not create current-month local backups:', error);
    return res.status(500).json({ success: false, error: 'Could not create current-month local backups.' });
  }
});

router.get('/backup/monthly/:categoryGroup/:month', requireBackupKey, async (req, res) => {
  const { categoryGroup, month } = req.params;
  const backupPath = getMonthlyBackupPath(categoryGroup, month);
  if (!backupPath) {
    return res.status(400).json({ success: false, error: 'Choose a valid backup group and month.' });
  }

  try {
    const contents = await fs.readFile(backupPath);
    res.set({
      'Cache-Control': 'no-store',
      'Content-Disposition': `attachment; filename="${path.basename(backupPath)}"`,
      'Content-Type': 'application/json'
    });
    return res.send(contents);
  } catch (error) {
    if (error.code === 'ENOENT') {
      return res.status(404).json({ success: false, error: 'The selected monthly backup was not found on the server disk.' });
    }
    console.error('Could not download monthly local backup:', error);
    return res.status(500).json({ success: false, error: 'Could not download the selected monthly backup.' });
  }
});

router.post('/backup/monthly/:categoryGroup/:month/restore', requireBackupKey, async (req, res) => {
  const { categoryGroup, month } = req.params;
  const backupPath = getMonthlyBackupPath(categoryGroup, month);
  if (!backupPath) {
    return res.status(400).json({ success: false, error: 'Choose a valid backup group and month.' });
  }

  try {
    const stats = await fs.stat(backupPath);
    if (stats.size > MAX_BACKUP_SIZE) {
      return res.status(413).json({ success: false, error: 'The selected monthly backup exceeds the 50 MB restore limit.' });
    }
    const backup = JSON.parse(await fs.readFile(backupPath, 'utf8'));
    const result = await restoreGroupBackup(backup, categoryGroup);
    return res.status(result.status).json(result.body);
  } catch (error) {
    if (error.code === 'ENOENT') {
      return res.status(404).json({ success: false, error: 'The selected monthly backup was not found on the server disk.' });
    }
    if (error instanceof SyntaxError) {
      return res.status(400).json({ success: false, error: 'The selected monthly backup is not valid JSON.' });
    }
    console.error('Could not restore monthly local backup:', error);
    return res.status(500).json({ success: false, error: 'Could not restore the selected monthly backup.' });
  }
});


router.post('/backup/restore', requireBackupKey, async (req, res) => {
  const result = await restoreDatabaseBackup(req.body);
  return res.status(result.status).json(result.body);
});

router.post('/backup/drive', requireBackupKey, async (req, res) => {
  try {
    const { drive, folderId } = getGoogleDrive();
    const backup = await createBackup();
    const exportedAt = new Date();
    const filename = `${DRIVE_BACKUP_PREFIX}${exportedAt.toISOString().replace(/[:.]/g, '-')}.json`;
    const created = await drive.files.create({
      requestBody: {
        name: filename,
        mimeType: 'application/json',
        parents: [folderId]
      },
      media: {
        mimeType: 'application/json',
        body: Readable.from(Buffer.from(JSON.stringify(backup)))
      },
      fields: 'id,name,createdTime',
      supportsAllDrives: true
    });
    return res.json({ success: true, backup: created.data });
  } catch (err) {
    console.error('Google Drive backup upload failed:', err);
    return res.status(500).json({ success: false, error: err.message || 'Could not upload the backup to Google Drive.' });
  }
});

router.get('/backup/drive', requireBackupKey, async (req, res) => {
  try {
    const { drive, folderId } = getGoogleDrive();
    const folder = await drive.files.get({
      fileId: folderId,
      fields: 'id,driveId,mimeType,trashed',
      supportsAllDrives: true
    });
    if (folder.data.trashed || folder.data.mimeType !== 'application/vnd.google-apps.folder') {
      throw new Error('The configured Google Drive backup folder does not exist or is not accessible.');
    }

    const escapedFolderId = folderId.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const result = await drive.files.list({
      q: `'${escapedFolderId}' in parents and name contains '${DRIVE_BACKUP_PREFIX}' and mimeType = 'application/json' and trashed = false`,
      fields: 'files(id,name,createdTime,size)',
      orderBy: 'createdTime desc',
      pageSize: 100,
      ...(folder.data.driveId ? { corpora: 'drive', driveId: folder.data.driveId } : {}),
      includeItemsFromAllDrives: true,
      supportsAllDrives: true
    });
    return res.json({ success: true, backups: result.data.files || [] });
  } catch (err) {
    console.error('Google Drive backup listing failed:', err);
    return res.status(500).json({ success: false, error: err.message || 'Could not list Google Drive backups.' });
  }
});

router.post('/backup/drive/restore', requireBackupKey, async (req, res) => {
  try {
    const { fileId } = req.body || {};
    if (typeof fileId !== 'string' || !fileId.trim()) {
      return res.status(400).json({ success: false, error: 'Select a Google Drive backup to restore.' });
    }

    const { drive, folderId } = getGoogleDrive();
    const metadata = await drive.files.get({
      fileId,
      fields: 'id,name,mimeType,parents,trashed,size',
      supportsAllDrives: true
    });
    const file = metadata.data;
    if (
      file.trashed ||
      file.mimeType !== 'application/json' ||
      !file.name.startsWith(DRIVE_BACKUP_PREFIX) ||
      !(file.parents || []).includes(folderId)
    ) {
      return res.status(400).json({ success: false, error: 'The selected file is not a valid backup in the configured Drive folder.' });
    }
    if (Number(file.size) > MAX_BACKUP_SIZE) {
      return res.status(413).json({ success: false, error: 'The selected backup exceeds the 50 MB restore limit.' });
    }

    const download = await drive.files.get(
      { fileId, alt: 'media', supportsAllDrives: true },
      { responseType: 'arraybuffer' }
    );
    const contents = Buffer.from(download.data);
    if (contents.length > MAX_BACKUP_SIZE) {
      return res.status(413).json({ success: false, error: 'The selected backup exceeds the 50 MB restore limit.' });
    }

    let backup;
    try {
      backup = JSON.parse(contents.toString('utf8'));
    } catch {
      return res.status(400).json({ success: false, error: 'The selected Google Drive file is not valid JSON.' });
    }
    const result = await restoreDatabaseBackup(backup);
    return res.status(result.status).json(result.body);
  } catch (err) {
    console.error('Google Drive backup restore failed:', err);
    return res.status(500).json({ success: false, error: err.message || 'Could not restore the Google Drive backup.' });
  }
});

// DELETE / CLEAR all maintenance requests from the database (Danger Zone)
router.delete('/clear-requests', async (req, res) => {
  try {
    await MaintenanceRequest.deleteMany({});
    res.json({ 
      success: true, 
      message: 'All maintenance requests have been permanently cleared from the database.' 
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// DELETE / CLEAR all push subscriptions (Fixes stale VAPID signature errors)
router.delete('/clear-subscriptions', async (req, res) => {
  try {
    await PushSubscription.deleteMany({});
    res.json({ 
      success: true, 
      message: 'All old push subscriptions have been cleared. You can now re-enable notifications.' 
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.startMonthlyBackupScheduler = startMonthlyBackupScheduler;

module.exports = router;