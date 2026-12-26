const path = require('path');
const multer = require('multer');
const { getEnv, ensureDirectories } = require('../config/env');
const { AppError, validateFileType } = require('../services/validation.service');

function createUploadMiddleware(overrides = {}) {
    const env = getEnv(overrides);
    ensureDirectories(env.paths);

    const storage = multer.diskStorage({
        destination: (_req, _file, cb) => {
            ensureDirectories(env.paths);
            cb(null, env.paths.uploadDir);
        },
        filename: (_req, file, cb) => {
            const ext = path.extname(file.originalname || '').toLowerCase() || '.bin';
            cb(null, `${Date.now()}-${Math.round(Math.random() * 1e6)}${ext}`);
        }
    });

    return multer({
        storage,
        limits: {
            fileSize: env.maxUploadSizeBytes
        },
        fileFilter: (_req, file, cb) => {
            const check = validateFileType(file.mimetype, file.originalname);
            if (!check.valid) {
                return cb(new AppError(400, check.reason, { code: 'INVALID_FILE_TYPE' }));
            }
            cb(null, true);
        }
    });
}

module.exports = {
    createUploadMiddleware
};
