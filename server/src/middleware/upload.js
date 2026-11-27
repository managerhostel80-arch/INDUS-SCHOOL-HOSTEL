const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { v2: cloudinary } = require('cloudinary');
const { CloudinaryStorage } = require('multer-storage-cloudinary');

const maxVideoSize = 20 * 1024 * 1024;
const videoFields = ['video', 'progressVideo', 'completionVideo'];

const cloudinaryConfig = {
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET
};

const hasCloudinaryConfig = Object.values(cloudinaryConfig).every(Boolean);

// Test Cloudinary connectivity synchronously at startup
let cloudinaryAvailable = false;
let storage;

async function initStorage() {
  if (hasCloudinaryConfig) {
    cloudinary.config(cloudinaryConfig);
    try {
      await cloudinary.api.ping();
      cloudinaryAvailable = true;
      console.log('Cloudinary connected - using Cloudinary storage');
    } catch (error) {
      cloudinaryAvailable = false;
      console.warn('Cloudinary unavailable, falling back to local storage:', error.message);
    }
  } else {
    console.log('Cloudinary not configured - using local storage');
  }

  if (cloudinaryAvailable) {
    storage = new CloudinaryStorage({
      cloudinary,
      params: (req, file) => ({
        folder: 'indus-hostel-maintenance',
        resource_type: file.mimetype.startsWith('video/') ? 'video' : 'image',
        allowed_formats: file.mimetype.startsWith('video/')
          ? ['mp4', 'mov', 'webm']
          : ['jpg', 'jpeg', 'png', 'webp'],
        access_mode: 'public'
      })
    });
  } else {
    const uploadDir = path.join(__dirname, '../../uploads');
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }

    storage = multer.diskStorage({
      destination: (req, file, cb) => {
        cb(null, uploadDir);
      },
      filename: (req, file, cb) => {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        cb(null, uniqueSuffix + path.extname(file.originalname));
      }
    });
  }
}

// Initialize storage immediately (blocking)
initStorage().catch(err => {
  console.error('Failed to initialize storage:', err);
  process.exit(1);
});

const fileFilter = (req, file, cb) => {
  // Allow uploads if Cloudinary is available OR we're using local storage
  // Block only in production with NO storage configured at all
  if (process.env.NODE_ENV === 'production' && !hasCloudinaryConfig && !cloudinaryAvailable) {
    return cb(new Error('Media uploads are unavailable until Cloudinary is configured.'), false);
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
  storage: () => storage, // Lazy getter to handle async init
  fileFilter: fileFilter,
  limits: { fileSize: 20 * 1024 * 1024, files: 2 }
});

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

      if (!hasOversizedVideo) return next();

      try {
        await Promise.all(uploadedFiles.map(file => new Promise((resolve, reject) => {
          // Use cloudinaryAvailable (actual connectivity) not hasCloudinaryConfig (just env vars)
          if (cloudinaryAvailable) {
            const resourceType = videoFields.includes(file.fieldname) ? 'video' : 'image';
            return cloudinary.uploader.destroy(file.filename, {
              invalidate: true,
              resource_type: resourceType
            }, (removeError) => removeError ? reject(removeError) : resolve());
          }

          // Local storage cleanup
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

    if (err.message === 'Media uploads are unavailable until Cloudinary is configured.') {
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

    // Only treat as auth failure if actually using Cloudinary
    const authenticationFailed = cloudinaryAvailable && (err.http_code === 401 || err.http_code === 403);
    return res.status(502).json({
      success: false,
      error: authenticationFailed
        ? 'Media storage authentication failed. Check the Cloudinary credentials configured on the backend.'
        : 'Media storage could not save this file. Check the backend configuration and retry.'
    });
  });
};

module.exports = { requestMediaUpload, completionMediaUpload };