const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
const { getEnv } = require('./env');

let sharedPool = null;
let lastConnectionString = null;

function isDatabaseConfigured(envOverride) {
    const env = envOverride || getEnv();
    return Boolean(env.databaseUrl);
}

function getStorageMode(envOverride) {
    return isDatabaseConfigured(envOverride) ? 'postgres' : 'excel';
}

function getPool(envOverride) {
    const env = envOverride || getEnv();
    if (!env.databaseUrl) {
        return null;
    }

    if (!sharedPool || lastConnectionString !== env.databaseUrl) {
        if (sharedPool) {
            sharedPool.end().catch(() => {});
        }
        sharedPool = new Pool({
            connectionString: env.databaseUrl,
            max: 10,
            idleTimeoutMillis: 30000
        });
        lastConnectionString = env.databaseUrl;
    }

    return sharedPool;
}

async function initDatabase(envOverride) {
    const pool = getPool(envOverride);
    if (!pool) {
        return { initialized: false, mode: 'excel' };
    }

    const schemaPath = path.join(__dirname, '../db/schema.sql');
    const sql = fs.readFileSync(schemaPath, 'utf8');
    await pool.query(sql);
    return { initialized: true, mode: 'postgres' };
}

async function closePool() {
    if (sharedPool) {
        await sharedPool.end();
        sharedPool = null;
        lastConnectionString = null;
    }
}

module.exports = {
    isDatabaseConfigured,
    getStorageMode,
    getPool,
    initDatabase,
    closePool
};
