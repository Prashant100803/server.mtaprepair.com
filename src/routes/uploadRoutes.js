import express from 'express';
import multer from 'multer';
import path from 'path';
import { protectAdmin } from '../middleware/auth.js';
import { requireCustomer, requireCsrf } from '../middleware/customerAuth.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { optimizeImage } from '../services/imageOptimizer.js';
import { requireVerifiedEmail } from '../services/emailVerification.js';
import { uploadsDir } from '../config/paths.js';

const router = express.Router();

// Same folder as the static /uploads route in index.js: server/uploads, or UPLOAD_DIR when set
// (independent of the directory the server process was started from).
const uploadDir = uploadsDir();

const storage = multer.diskStorage({
  destination(req, file, cb) {
    cb(null, uploadDir);
  },
  filename(req, file, cb) {
    const cleanExt = path.extname(file.originalname).toLowerCase();
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
    cb(null, `${file.fieldname}-${uniqueSuffix}${cleanExt}`);
  }
});

// Admin Image Filter (Images only, 10MB)
const imageFilter = (req, file, cb) => {
  const allowed = /jpeg|jpg|png|webp|svg/;
  const ext = allowed.test(path.extname(file.originalname).toLowerCase());
  const mime = allowed.test(file.mimetype);

  if (ext && mime) {
    cb(null, true);
  } else {
    cb(new Error('Images only (jpg, jpeg, png, webp, svg)'));
  }
};

// Customer Media Filter (Images & Short Videos up to 40MB)
// Both the extension AND the declared type must match an allowed media kind; files keep only
// allow-listed extensions, so nothing executable (html, svg, js) can ever be stored from customers.
const CUSTOMER_IMAGE_EXTS = ['.jpg', '.jpeg', '.png', '.webp', '.heic', '.heif'];
const CUSTOMER_VIDEO_EXTS = ['.mp4', '.mov', '.webm', '.3gp', '.m4v', '.mkv'];
const customerMediaFilter = (req, file, cb) => {
  const ext = path.extname(file.originalname).toLowerCase();
  const isImage = CUSTOMER_IMAGE_EXTS.includes(ext) && /^image\/(jpeg|png|webp|heic|heif)$/.test(file.mimetype);
  const isVideo = CUSTOMER_VIDEO_EXTS.includes(ext) && /^video\/(mp4|quicktime|webm|3gpp|x-m4v|x-matroska)$/.test(file.mimetype);

  if (isImage || isVideo) {
    cb(null, true);
  } else {
    cb(new Error('Invalid file type. Please upload a valid image (JPG, PNG, WebP) or short video (MP4, MOV, WebM).'));
  }
};

const adminUpload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB limit
  fileFilter: imageFilter
});

const customerUpload = multer({
  storage,
  limits: { fileSize: 40 * 1024 * 1024 }, // 40MB limit for short 10-12s video
  fileFilter: customerMediaFilter
});

// 1. Admin Image Upload Route
router.post('/', protectAdmin, adminUpload.single('image'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ message: 'No file uploaded' });
  }

  const fileUrl = `/uploads/${req.file.filename}`;
  optimizeImage(req.file.path); // background: creates the WebP copy, never blocks the response
  res.json({
    message: 'File uploaded successfully',
    url: fileUrl,
    filename: req.file.filename
  });
});

// 2. Customer Media Upload Route (signed-in customers only - photo or short video of the device).
// Auth, CSRF and rate limit run BEFORE multer, so anonymous requests never write to disk.
const customerUploadLimit = rateLimit({ name: 'customer-media', max: 20, windowMs: 60 * 60000, key: (r) => r.customer.id });
router.post('/customer-media', requireCustomer, requireCsrf, requireVerifiedEmail, customerUploadLimit, (req, res) => {
  customerUpload.single('media')(req, res, (err) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({ message: 'File is too large. Maximum allowed size is 40MB.' });
      }
      return res.status(400).json({ message: `Upload error: ${err.message}` });
    } else if (err) {
      return res.status(400).json({ message: err.message || 'File upload failed' });
    }

    if (!req.file) {
      return res.status(400).json({ message: 'No file was provided for upload' });
    }

    const fileUrl = `/uploads/${req.file.filename}`;
    if (req.file.mimetype.startsWith('image/')) optimizeImage(req.file.path);
    const isVideo = req.file.mimetype.startsWith('video/');
    const isImage = req.file.mimetype.startsWith('image/');

    res.json({
      success: true,
      message: `${isVideo ? 'Video' : 'Photo'} uploaded successfully`,
      url: fileUrl,
      filename: req.file.filename,
      mimetype: req.file.mimetype,
      mediaType: isVideo ? 'video' : 'photo',
      size: req.file.size
    });
  });
});

export default router;
