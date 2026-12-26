const express = require('express');
const { getEnv, ensureDirectories } = require('./config/env');
const { getStorageMode, initDatabase } = require('./config/database');
const { authenticateOptional } = require('./middleware/auth.middleware');
const { createAuthRouter } = require('./routes/auth.routes');
const { createExtractionRouter } = require('./routes/extraction.routes');
const { createCertificateRouter } = require('./routes/certificate.routes');
const { createAnalyticsRouter } = require('./routes/analytics.routes');
const { createAiRouter } = require('./routes/ai.routes');
const { apiErrorHandler } = require('./middleware/error.middleware');

function createApp(deps = {}) {
    const env = deps.env || getEnv(deps.envOverrides);
    ensureDirectories(env.paths);

    const app = express();
    app.use(express.static(env.paths.publicDir));
    app.use(express.json());
    app.use(authenticateOptional({ env }));

    app.get('/api/health', (_req, res) => {
        res.json({
            status: 'ok',
            storageMode: getStorageMode(env)
        });
    });

    app.use('/api', createAuthRouter({ ...deps, env }));
    app.use('/api', createExtractionRouter({ ...deps, env }));
    app.use('/api', createCertificateRouter({ ...deps, env }));
    app.use('/api', createAnalyticsRouter({ ...deps, env }));
    app.use('/api', createAiRouter({ ...deps, env }));

    app.use(apiErrorHandler);

    return app;
}

function startServer(deps = {}) {
    const env = deps.env || getEnv(deps.envOverrides);
    initDatabase(env).catch((err) => {
        console.warn('Database initialization deferred:', err.message);
    });
    const app = createApp({ ...deps, env });
    return app.listen(env.port, () => {
        console.log(`Server listening on port ${env.port}`);
    });
}

if (require.main === module) {
    startServer();
}

module.exports = {
    createApp,
    startServer
};
