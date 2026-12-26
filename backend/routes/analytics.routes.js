const express = require('express');
const { createCertificateController } = require('../controllers/certificate.controller');

function createAnalyticsRouter(deps = {}) {
    const router = express.Router();
    const controller = createCertificateController(deps);

    router.get('/analytics/summary', controller.getAnalyticsSummary);

    return router;
}

module.exports = {
    createAnalyticsRouter
};
