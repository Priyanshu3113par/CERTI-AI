const fs = require('fs');
const path = require('path');
require('dotenv').config();

const rootDir = path.resolve(__dirname, '../..');

function buildEnvConfig(overrides = {}) {
    const uploadDir = overrides.uploadDir || path.join(rootDir, 'uploads');
    const downloadDir = overrides.downloadDir || path.join(rootDir, 'downloads');
    const publicDir = overrides.publicDir || path.join(rootDir, 'public');
    const excelFilePath = overrides.excelFilePath || path.join(downloadDir, 'certificates.xlsx');

    return {
        port: Number(process.env.PORT) || 3000,
        nodeEnv: process.env.NODE_ENV || 'development',
        geminiApiKey: (process.env.GEMINI_API_KEY || '').trim(),
        ocrSpaceApiKey: (process.env.OCR_SPACE_API_KEY || process.env.OCR_API_KEY || '').trim(),
        databaseUrl: (process.env.DATABASE_URL || '').trim(),
        aiServiceUrl: (process.env.AI_SERVICE_URL || 'http://localhost:8000').trim(),
        redisUrl: (process.env.REDIS_URL || 'redis://localhost:6379').trim(),
        maxUploadSizeBytes: Number(process.env.MAX_UPLOAD_SIZE_BYTES) || 5 * 1024 * 1024,
        paths: {
            rootDir,
            uploadDir,
            downloadDir,
            publicDir,
            excelFilePath
        }
    };
}

function ensureDirectories(paths) {
    if (!fs.existsSync(paths.uploadDir)) {
        fs.mkdirSync(paths.uploadDir, { recursive: true });
    }
    if (!fs.existsSync(paths.downloadDir)) {
        fs.mkdirSync(paths.downloadDir, { recursive: true });
    }
}

module.exports = {
    getEnv: buildEnvConfig,
    ensureDirectories
};
