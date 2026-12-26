const multer = require('multer');
const { AppError } = require('../services/validation.service');

function apiErrorHandler(err, req, res, next) {
    if (!req.path.startsWith('/api/')) {
        return next(err);
    }

    if (err instanceof multer.MulterError) {
        const message =
            err.code === 'LIMIT_FILE_SIZE'
                ? 'Uploaded file exceeds the maximum allowed size (5MB).'
                : err.message;
        return res.status(400).json({ error: message, code: err.code });
    }

    if (err instanceof AppError) {
        const payload = {
            error: err.message,
            code: err.code
        };
        if (err.details && typeof err.details === 'object') {
            Object.assign(payload, err.details);
        }
        return res.status(err.statusCode).json(payload);
    }

    console.error('API request error:', err);
    return res.status(500).json({
        error: err.message || 'The request could not be processed. Please check the server logs and try again.'
    });
}

module.exports = {
    apiErrorHandler
};
