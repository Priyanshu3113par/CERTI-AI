const axios = require('axios');
const { getEnv } = require('../config/env');
const { createCertificateRepository } = require('../repositories/certificate.repository');
const { AppError } = require('../services/validation.service');

function createAiController(deps = {}) {
    const resolveEnv = () => deps.env || getEnv();
    const httpClient = deps.httpClient || axios;
    const getRepo = () => deps.repository || createCertificateRepository({ env: resolveEnv() });

    async function forwardToAi(pathSuffix, payload) {
        const env = resolveEnv();
        const baseUrl = (env.aiServiceUrl || 'http://localhost:8000').replace(/\/$/, '');
        try {
            const response = await httpClient.post(`${baseUrl}${pathSuffix}`, payload, {
                timeout: 30000
            });
            return response.data;
        } catch (err) {
            if (err.response) {
                throw new AppError(
                    err.response.status,
                    err.response.data?.detail || err.response.data?.error || 'AI service error.',
                    { code: 'AI_SERVICE_ERROR' }
                );
            }
            throw new AppError(
                503,
                'AI RAG service is currently unavailable. Start ai-service (FastAPI) or Docker Compose.',
                { code: 'AI_SERVICE_UNAVAILABLE' }
            );
        }
    }

    async function queryAssistant(req, res, next) {
        try {
            const { question, filters, top_k, conversation_id } = req.body || {};
            if (!question || !String(question).trim()) {
                throw new AppError(400, 'Question is required.', { code: 'MISSING_QUESTION' });
            }

            const records = await getRepo().listCertificates();
            const result = await forwardToAi('/rag/query', {
                question: String(question).trim(),
                filters: filters || {},
                top_k: top_k || 5,
                conversation_id: conversation_id || null,
                records
            });
            res.json(result);
        } catch (err) {
            next(err);
        }
    }

    async function summarizeCertificates(req, res, next) {
        try {
            const records = await getRepo().listCertificates();
            const result = await forwardToAi('/agents/summarize', {
                ...(req.body || {}),
                records
            });
            res.json(result);
        } catch (err) {
            next(err);
        }
    }

    async function normalizeSkills(req, res, next) {
        try {
            const result = await forwardToAi('/agents/normalize-skills', req.body || {});
            res.json(result);
        } catch (err) {
            next(err);
        }
    }

    async function runEvaluation(req, res, next) {
        try {
            const result = await forwardToAi('/evaluate/run', req.body || {});
            res.json(result);
        } catch (err) {
            next(err);
        }
    }

    return {
        queryAssistant,
        summarizeCertificates,
        normalizeSkills,
        runEvaluation
    };
}

module.exports = {
    createAiController
};
