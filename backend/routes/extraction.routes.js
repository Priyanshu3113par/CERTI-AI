const express = require('express');
const { createExtractionController } = require('../controllers/extraction.controller');
const { createUploadMiddleware } = require('../middleware/upload.middleware');

function createExtractionRouter(deps = {}) {
    const router = express.Router();
    const upload = deps.uploadMiddleware || createUploadMiddleware(deps.envOverrides);
    const controller = createExtractionController(deps);

    router.post('/extract', upload.single('image'), controller.extractCertificate);

    return router;
}

module.exports = {
    createExtractionRouter
};
