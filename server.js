const { createApp, startServer } = require('./backend/server');

if (require.main === module) {
    startServer();
}

module.exports = {
    createApp,
    startServer
};
