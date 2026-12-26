const crypto = require('crypto');
const { getEnv } = require('../config/env');
const { createCertificateRepository } = require('../repositories/certificate.repository');

let bullQueue = null;

function getBullQueue(env) {
    if (process.env.USE_BULLMQ !== 'true' || !env.redisUrl) {
        return null;
    }
    if (!bullQueue) {
        const { Queue } = require('bullmq');
        const IORedis = require('ioredis');
        const connection = new IORedis(env.redisUrl, { maxRetriesPerRequest: null });
        bullQueue = new Queue('certiai-jobs', { connection });
    }
    return bullQueue;
}

/**
 * Enqueue a background processing job (BullMQ + Redis when enabled, or tracked async fallback).
 */
async function enqueueJob(jobType, payload, handler, deps = {}) {
    const env = deps.env || getEnv();
    const repo = deps.repository || createCertificateRepository({ env });
    const queue = getBullQueue(env);

    if (queue) {
        const bullJob = await queue.add(jobType, payload, { attempts: 3 });
        const tracked = await repo.recordJob({
            id: String(bullJob.id),
            jobType,
            status: 'queued',
            payload
        });
        return tracked;
    }

    const jobId = crypto.randomUUID();
    if (typeof handler === 'function') {
        try {
            const result = await handler(payload);
            return repo.recordJob({
                id: jobId,
                jobType,
                status: 'completed',
                payload,
                result
            });
        } catch (err) {
            return repo.recordJob({
                id: jobId,
                jobType,
                status: 'failed',
                payload,
                errorMessage: err.message
            });
        }
    }

    return repo.recordJob({
        id: jobId,
        jobType,
        status: 'queued',
        payload
    });
}

module.exports = {
    enqueueJob
};
