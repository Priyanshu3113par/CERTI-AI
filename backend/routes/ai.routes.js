const express = require('express');
const { createAiController } = require('../controllers/ai.controller');

function createAiRouter(deps = {}) {
    const router = express.Router();
    const controller = createAiController(deps);

    router.post('/ai/query', controller.queryAssistant);
    router.post('/ai/summarize', controller.summarizeCertificates);
    router.post('/ai/skills/normalize', controller.normalizeSkills);
    router.post('/ai/evaluate', controller.runEvaluation);

    return router;
}

module.exports = {
    createAiRouter
};
