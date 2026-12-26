const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { getEnv, ensureDirectories } = require('../config/env');
const { getPool, isDatabaseConfigured } = require('../config/database');
const { AppError } = require('./validation.service');

const ALLOWED_ROLES = new Set(['admin', 'reviewer', 'viewer']);

function getSecret(env) {
    return process.env.JWT_SECRET || env.jwtSecret || 'certiai-dev-jwt-secret-change-me';
}

function hashPassword(password) {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(password, salt, 64).toString('hex');
    return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
    const [salt, keyHex] = String(storedHash || '').split(':');
    if (!salt || !keyHex) return false;
    const derived = crypto.scryptSync(password, salt, 64);
    const keyBuf = Buffer.from(keyHex, 'hex');
    if (derived.length !== keyBuf.length) return false;
    return crypto.timingSafeEqual(derived, keyBuf);
}

function base64UrlEncode(obj) {
    return Buffer.from(JSON.stringify(obj)).toString('base64url');
}

function signToken(payload, env, expiresInSec = 60 * 60 * 24) {
    const header = base64UrlEncode({ alg: 'HS256', typ: 'JWT' });
    const now = Math.floor(Date.now() / 1000);
    const body = base64UrlEncode({ ...payload, iat: now, exp: now + expiresInSec });
    const sig = crypto
        .createHmac('sha256', getSecret(env))
        .update(`${header}.${body}`)
        .digest('base64url');
    return `${header}.${body}.${sig}`;
}

function verifyToken(token, env) {
    const parts = String(token || '').split('.');
    if (parts.length !== 3) {
        throw new AppError(401, 'Invalid authentication token.', { code: 'INVALID_TOKEN' });
    }
    const [header, body, sig] = parts;
    const expectedSig = crypto
        .createHmac('sha256', getSecret(env))
        .update(`${header}.${body}`)
        .digest('base64url');

    const sigBuf = Buffer.from(sig);
    const expectedBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
        throw new AppError(401, 'Invalid token signature.', { code: 'INVALID_TOKEN' });
    }

    const decoded = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (decoded.exp && decoded.exp < Math.floor(Date.now() / 1000)) {
        throw new AppError(401, 'Authentication token expired.', { code: 'TOKEN_EXPIRED' });
    }
    return decoded;
}

function getUsersStorePath(env) {
    ensureDirectories(env.paths);
    return path.join(env.paths.downloadDir, 'users_store.json');
}

function readLocalUsers(env) {
    const storePath = getUsersStorePath(env);
    if (!fs.existsSync(storePath)) return [];
    try {
        const parsed = JSON.parse(fs.readFileSync(storePath, 'utf8'));
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

function writeLocalUsers(env, users) {
    fs.writeFileSync(getUsersStorePath(env), JSON.stringify(users, null, 2), 'utf8');
}

async function registerUser({ email, password, name, role = 'viewer' }, deps = {}) {
    const env = deps.env || getEnv();
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanName = String(name || '').trim() || cleanEmail.split('@')[0];
    const cleanRole = ALLOWED_ROLES.has(role) ? role : 'viewer';

    if (!cleanEmail || !cleanEmail.includes('@')) {
        throw new AppError(400, 'Valid email is required.', { code: 'INVALID_EMAIL' });
    }
    if (!password || String(password).length < 6) {
        throw new AppError(400, 'Password must be at least 6 characters.', { code: 'WEAK_PASSWORD' });
    }

    const passwordHash = hashPassword(String(password));

    if (isDatabaseConfigured(env)) {
        const pool = deps.pool || getPool(env);
        const existing = await pool.query('SELECT id FROM users WHERE email = $1', [cleanEmail]);
        if (existing.rows.length > 0) {
            throw new AppError(409, 'Email is already registered.', { code: 'EMAIL_EXISTS' });
        }
        const res = await pool.query(
            `INSERT INTO users (email, password_hash, name, role)
             VALUES ($1, $2, $3, $4)
             RETURNING id, email, name, role, created_at`,
            [cleanEmail, passwordHash, cleanName, cleanRole]
        );
        const user = res.rows[0];
        const token = signToken({ sub: user.id, email: user.email, name: user.name, role: user.role }, env);
        return { user, token };
    }

    const users = readLocalUsers(env);
    if (users.some((u) => u.email === cleanEmail)) {
        throw new AppError(409, 'Email is already registered.', { code: 'EMAIL_EXISTS' });
    }

    const user = {
        id: crypto.randomUUID(),
        email: cleanEmail,
        password_hash: passwordHash,
        name: cleanName,
        role: cleanRole,
        created_at: new Date().toISOString()
    };
    users.push(user);
    writeLocalUsers(env, users);

    const safeUser = { id: user.id, email: user.email, name: user.name, role: user.role, created_at: user.created_at };
    const token = signToken({ sub: user.id, email: user.email, name: user.name, role: user.role }, env);
    return { user: safeUser, token };
}

async function loginUser({ email, password }, deps = {}) {
    const env = deps.env || getEnv();
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanEmail || !password) {
        throw new AppError(400, 'Email and password are required.', { code: 'MISSING_CREDENTIALS' });
    }

    let user = null;
    if (isDatabaseConfigured(env)) {
        const pool = deps.pool || getPool(env);
        const res = await pool.query('SELECT * FROM users WHERE email = $1', [cleanEmail]);
        user = res.rows[0] || null;
    } else {
        const users = readLocalUsers(env);
        user = users.find((u) => u.email === cleanEmail) || null;
    }

    if (!user || !verifyPassword(String(password), user.password_hash)) {
        throw new AppError(401, 'Invalid email or password.', { code: 'INVALID_CREDENTIALS' });
    }

    const safeUser = { id: user.id, email: user.email, name: user.name, role: user.role, created_at: user.created_at };
    const token = signToken({ sub: user.id, email: user.email, name: user.name, role: user.role }, env);
    return { user: safeUser, token };
}

module.exports = {
    registerUser,
    loginUser,
    verifyToken
};
