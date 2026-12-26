const express = require('express');
const { createCertificateController } = require('../controllers/certificate.controller');
const { requireAuth } = require('../middleware/auth.middleware');

function createCertificateRouter(deps = {}) {
    const router = express.Router();
    const controller = createCertificateController(deps);

    router.get('/records', controller.listRecords);
    router.get('/certificates/review-queue', controller.getReviewQueue);
    router.get('/certificates/:id', controller.getCertificateById);
    router.patch('/certificates/:id/review', requireAuth(['admin', 'reviewer'], deps), controller.reviewCertificate);
    router.get('/jobs', controller.listJobs);
    router.get('/download-excel', controller.downloadExcel);
    router.post('/export/excel', controller.exportFilteredExcel);
    router.get('/export/excel', controller.exportFilteredExcel);

    return router;
}

module.exports = {
    createCertificateRouter
};
