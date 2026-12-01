const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const ImageKit = require('@imagekit/nodejs');
const { toFile } = require('@imagekit/nodejs');

const maxVideoSize = 20 * 1024 * 1024;
const videoFields = ['video', 'progressVideo', 'completionVideo'];
const imageKitPrivateKey = process.env.IMAGEKIT_PRIVATE_KEY;
const hasImageKitConfig = Boolean(imageKitPrivateKey);
const persistentStorageError = 'Media uploads are unavailable until ImageKit is configured.';
const imageKit = hasImageKitConfig ? new ImageKit({ privateKey: imageKitPrivateKey }) : null;
const uploadDir = path.join(__dirname, '../../uploads');

const createDiskStorage = () => {
  if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
  }

  return multer.diskStorage({
    destination: (req, file, cb) => cb(null, uploadDir),
    filename: (req, file, cb) => {
      const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
      cb(null, uniqueSuffix + path.extname(file.originalname));
    }
  });
};

const storage = hasImageKitConfig ? multer.memoryStorage() : createDiskStorage();

const respondToStorageError = (res, err) => {
  console.error('Media storage failed during upload:', {
    name: err.name,
    message: err.message,
    status: err.status
  });
  const authenticationFailed = err.status === 401 || err.status === 403;
  return res.status(502).json({
    success: false,
    error: authenticationFailed
      ? 'Media storage authentication failed. Check IMAGEKIT_PRIVATE_KEY on the backend.'
      : 'ImageKit could not save this file. Check the backend configuration and retry.'
  });
};

const fileFilter = (req, file, cb) => {
  if (process.env.NODE_ENV === 'production' && !hasImageKitConfig) {
    return cb(new Error(persistentStorageError), false);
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
  storage,
  fileFilter: fileFilter,
  limits: { fileSize: 20 * 1024 * 1024, files: 5 }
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
  upload.fields(fields)(req, res, async (err) => {
    if (!err) {
      const uploadedFiles = Object.values(req.files || {}).flat();
      const hasOversizedVideo = uploadedFiles.some(file =>
        videoFields.includes(file.fieldname) && file.size > maxVideoSize
      );

      if (hasOversizedVideo) {
        return res.status(413).json({ success: false, error: 'Videos must be 20 MB or smaller.' });
      }

      req.uploadedMedia = {};
      if (!hasImageKitConfig || uploadedFiles.length === 0) {
        Object.entries(req.files || {}).forEach(([fieldName, files]) => {
          req.uploadedMedia[fieldName] = files[0].path?.startsWith('http')
            ? files[0].path
            : `/uploads/${files[0].filename}`;
        });
        return next();
      }

      const uploadedToImageKit = [];
      try {
        const uploadResults = await Promise.allSettled(uploadedFiles.map(async file => {
          const extension = path.extname(file.originalname).toLowerCase();
          const fileName = `${crypto.randomBytes(16).toString('hex')}${extension}`;
          const response = await imageKit.files.upload({
            file: await toFile(file.buffer, fileName, { type: file.mimetype }),
            fileName,
            folder: 'indus-hostel-maintenance',
            useUniqueFileName: false
          });

          if (response.fileId) {
            file.fileId = response.fileId;
            uploadedToImageKit.push(file);
          }
          if (!response.url || !response.fileId) {
            throw new Error('ImageKit upload response did not include a file URL and ID.');
          }

          file.path = response.url;
          file.filename = response.name || fileName;
          req.uploadedMedia[file.fieldname] = response.url;
        }));
        const failedUpload = uploadResults.find(result => result.status === 'rejected');
        if (failedUpload) throw failedUpload.reason;
        return next();
      } catch (uploadError) {
        const cleanupResults = await Promise.allSettled(
          uploadedToImageKit.map(file => imageKit.files.delete(file.fileId))
        );
        cleanupResults.forEach(result => {
          if (result.status === 'rejected') {
            console.error('Unable to remove partial ImageKit upload:', {
              name: result.reason.name,
              message: result.reason.message
            });
          }
        });
        return respondToStorageError(res, uploadError);
      }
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

    if (err.message === persistentStorageError) {
      return res.status(503).json({ success: false, error: err.message });
    }

    if (err.message === 'Upload an image or an MP4, WebM, or MOV video.') {
      return res.status(400).json({ success: false, error: err.message });
    }

    return respondToStorageError(res, err);
  });
};

module.exports = { requestMediaUpload, completionMediaUpload };