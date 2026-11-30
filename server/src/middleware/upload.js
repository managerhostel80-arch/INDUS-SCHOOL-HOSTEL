const multer = require('multer');
const path = require('path');
const fs = require('fs');
const ImageKit = require('imagekit');

const maxVideoSize = 20 * 1024 * 1024;
const videoFields = ['video', 'progressVideo', 'completionVideo'];

const imagekitConfig = {
  publicKey: process.env.IMAGEKIT_PUBLIC_KEY,
  privateKey: process.env.IMAGEKIT_PRIVATE_KEY,
  urlEndpoint: process.env.IMAGEKIT_URL_ENDPOINT
};

const hasImageKitConfig = Object.values(imagekitConfig).every(Boolean);

let imagekitAvailable = false;
let imagekit;
let storage;

// Create uploads directory for fallback storage (used when ImageKit fails)
const uploadDir = path.join(__dirname, '../../uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

// Initialize storage synchronously at module load time
function initStorage() {
  if (hasImageKitConfig) {
    imagekit = new ImageKit(imagekitConfig);
    try {
      // Test ImageKit connectivity (synchronous check - just verify credentials are valid format)
      // Note: Full connectivity test is async, but we set up local storage first as fallback
      imagekitAvailable = true;
      console.log('ImageKit configured - testing connectivity...');
    } catch (error) {
      imagekitAvailable = false;
      console.warn('ImageKit configuration error, will use local storage fallback:', error.message);
    }
  } else {
    console.log('ImageKit not configured - using local storage');
  }

  // Use memory storage when ImageKit is configured (files will be uploaded to ImageKit)
  // Use disk storage only when ImageKit is NOT configured (local-only mode)
  if (hasImageKitConfig) {
    // Memory storage - files stay in memory, no disk I/O needed
    // This works on ephemeral filesystems (Render, Vercel, etc.)
    storage = multer.memoryStorage();
    console.log('Using memory storage for ImageKit uploads (with local disk fallback)');
  } else {
    // Local-only mode - use disk storage
    storage = multer.diskStorage({
      destination: (req, file, cb) => {
        cb(null, uploadDir);
      },
      filename: (req, file, cb) => {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        cb(null, uniqueSuffix + path.extname(file.originalname));
      }
    });
    console.log('Using disk storage for local uploads');
  }

  // Test ImageKit connectivity asynchronously but don't block startup
  if (hasImageKitConfig && imagekit) {
    imagekit.listFiles({ limit: 1 })
      .then(() => {
        imagekitAvailable = true;
        console.log('ImageKit connected - will use ImageKit storage for uploads');
      })
      .catch((error) => {
        imagekitAvailable = false;
        console.warn('ImageKit unavailable, using local storage fallback:', error.message);
      });
  }
}

// Initialize storage immediately (synchronous)
initStorage();

const fileFilter = (req, file, cb) => {
  // Allow uploads if ImageKit is available OR we're using local storage
  // Block only in production with NO storage configured at all
  if (process.env.NODE_ENV === 'production' && !hasImageKitConfig && !imagekitAvailable) {
    return cb(new Error('Media uploads are unavailable until ImageKit is configured.'), false);
  }

  const isImage = file.mimetype.startsWith('image/');
  const isSupportedVideo = videoFields.includes(file.fieldname) &&
    ['video/mp4', 'video/webm', 'video/quicktime'].includes(file.mimetype);

  if (isImage || isSupportedVideo) {
    cb(null, true);
  } else {
    cb(new Error('Upload an image or an MP4, WebM, or MOV video.'), false);
  }
};

const upload = multer({
  storage: storage,
  fileFilter: fileFilter,
  limits: { fileSize: 20 * 1024 * 1024, files: 5 }
});

// Upload file to ImageKit and return the URL
async function uploadToImageKit(file) {
  // If ImageKit is not available or not configured, use local storage
  if (!imagekitAvailable || !imagekit) {
    if (file.path) {
      // Disk storage - file already saved locally
      return `/uploads/${file.filename}`;
    }
    // Memory storage without ImageKit - save to disk as fallback
    if (file.buffer) {
      const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
      const filename = uniqueSuffix + path.extname(file.originalname);
      const filePath = path.join(uploadDir, filename);
      fs.writeFileSync(filePath, file.buffer);
      return `/uploads/${filename}`;
    }
    throw new Error('File has neither buffer nor path');
  }

  try {
    // Handle both memory storage (file.buffer) and disk storage (file.path)
    let fileBuffer;
    if (file.buffer) {
      // Memory storage - file is in memory
      fileBuffer = file.buffer;
    } else if (file.path) {
      // Disk storage - read from filesystem
      fileBuffer = fs.readFileSync(file.path);
    } else {
      throw new Error('File has neither buffer nor path');
    }

    const folder = 'indus-hostel-maintenance';
    const fileName = file.filename || file.originalname || `upload-${Date.now()}`;

    const response = await imagekit.upload({
      file: fileBuffer,
      fileName: fileName,
      folder: folder,
      useUniqueFileName: false,
      isPrivateFile: false
    });

    // Delete local temp file after successful upload (only for disk storage)
    if (file.path) {
      fs.unlinkSync(file.path);
    }

    return response.url;
  } catch (error) {
    console.error('ImageKit upload failed, falling back to local storage:', error);
    // Fallback to local storage on upload failure
    if (file.path) {
      // Disk storage - file already saved locally
      return `/uploads/${file.filename}`;
    }
    // Memory storage - save to disk as fallback
    if (file.buffer) {
      const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
      const filename = uniqueSuffix + path.extname(file.originalname);
      const filePath = path.join(uploadDir, filename);
      fs.writeFileSync(filePath, file.buffer);
      return `/uploads/${filename}`;
    }
    throw error;
  }
}

const requestMediaUpload = (req, res, next) => {
  handleMediaUpload([
    { name: 'photo', maxCount: 1 },
    { name: 'video', maxCount: 1 }
  ])(req, res, next);
};

const completionMediaUpload = (req, res, next) => {
  handleMediaUpload([
    { name: 'photo', maxCount: 1 },
    { name: 'video', maxCount: 1 },
    { name: 'completionPhoto', maxCount: 1 },
    { name: 'progressVideo', maxCount: 1 },
    { name: 'completionVideo', maxCount: 1 }
  ])(req, res, next);
};

const handleMediaUpload = (fields) => (req, res, next) => {
  // Ensure storage is initialized before handling upload
  if (!storage) {
    return res.status(503).json({ success: false, error: 'Media storage not initialized. Please retry.' });
  }

  upload.fields(fields)(req, res, async (err) => {
    if (!err) {
      const uploadedFiles = Object.values(req.files || {}).flat();
      const hasOversizedVideo = uploadedFiles.some(file =>
        videoFields.includes(file.fieldname) && file.size > maxVideoSize
      );

      if (!hasOversizedVideo) {
        // Upload files to ImageKit (or keep local) and attach URLs to req
        try {
          req.uploadedMedia = {};
          for (const [fieldName, files] of Object.entries(req.files || {})) {
            if (files && files.length > 0) {
              const file = files[0];
              const url = await uploadToImageKit(file);
              req.uploadedMedia[fieldName] = url;
            }
          }
        } catch (uploadError) {
          console.error('Media upload processing failed:', uploadError);
          return res.status(500).json({
            success: false,
            error: 'Failed to process uploaded media.'
          });
        }
        return next();
      }

      // Clean up oversized files
      try {
        await Promise.all(uploadedFiles.map(file => new Promise((resolve, reject) => {
          const filePath = file.path;
          if (filePath && fs.existsSync(filePath)) {
            fs.unlink(filePath, (unlinkErr) => unlinkErr ? reject(unlinkErr) : resolve());
          } else {
            resolve();
          }
        })));
      } catch (removeError) {
        console.error('Unable to remove rejected media upload:', {
          name: removeError.name,
          message: removeError.message
        });
        return res.status(500).json({
          success: false,
          error: 'The video exceeds the 20 MB limit, and temporary uploaded media could not be cleaned up.'
        });
      }

      return res.status(413).json({
        success: false,
        error: 'Videos must be 20 MB or smaller.'
      });
    }

    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_UNEXPECTED_FILE') {
        console.error('Rejected unexpected media upload field:', err.field);
        return res.status(400).json({
          success: false,
          error: `Unexpected upload field "${err.field}". Expected completionPhoto and completionVideo for completion uploads.`
        });
      }

      const error = err.code === 'LIMIT_FILE_SIZE'
        ? 'Each attachment must be 20 MB or smaller.'
        : err.message;
      return res.status(400).json({ success: false, error });
    }

    if (err.message === 'Media uploads are unavailable until ImageKit is configured.') {
      return res.status(503).json({ success: false, error: err.message });
    }

    if (err.message === 'Upload an image or an MP4, WebM, or MOV video.') {
      return res.status(400).json({ success: false, error: err.message });
    }

    console.error('Media storage failed during upload:', {
      name: err.name,
      message: err.message,
      http_code: err.http_code
    });

    // Only treat as auth failure if actually using ImageKit
    const authenticationFailed = imagekitAvailable && (err.http_code === 401 || err.http_code === 403);
    return res.status(502).json({
      success: false,
      error: authenticationFailed
        ? 'Media storage authentication failed. Check the ImageKit credentials configured on the backend.'
        : 'Media storage could not save this file. Check the backend configuration and retry.'
    });
  });
};

module.exports = { requestMediaUpload, completionMediaUpload };