const { getEnv } = require('../config/env');
const { verifyToken } = require('../services/auth.service');
const { AppError } = require('../services/validation.service');

function extractBearerToken(req) {
    const header = req.headers?.authorization || '';
    if (!header.startsWith('Bearer ')) return null;
    return header.slice(7).trim();
}

function authenticateOptional(deps = {}) {
    return (req, _res, next) => {
        const token = extractBearerToken(req);
        if (!token) return next();

        try {
            const env = deps.env || getEnv();
            req.user = verifyToken(token, env);
            return next();
        } catch (err) {
            return next(err);
        }
    };
}

function requireAuth(allowedRoles = [], deps = {}) {
    return (req, _res, next) => {
        const env = deps.env || getEnv();
        const authRequired = process.env.AUTH_REQUIRED === 'true';
        const token = extractBearerToken(req);

        if (!token) {
            if (!authRequired) {
                return next();
            }
            return next(new AppError(401, 'Authentication required.', { code: 'AUTH_REQUIRED' }));
        }

        try {
            const user = verifyToken(token, env);
            req.user = user;
            if (allowedRoles.length > 0 && !allowedRoles.includes(user.role)) {
                return next(new AppError(403, 'Insufficient permissions for this action.', { code: 'FORBIDDEN' }));
            }
            return next();
        } catch (err) {
            return next(err);
        }
    };
}

function requireAuthenticatedUser(deps = {}) {
    return (req, _res, next) => {
        const token = extractBearerToken(req);
        if (!token) {
            return next(new AppError(401, 'Authentication required.', { code: 'AUTH_REQUIRED' }));
        }
        try {
            const env = deps.env || getEnv();
            req.user = verifyToken(token, env);
            return next();
        } catch (err) {
            return next(err);
        }
    };
}

module.exports = {
    authenticateOptional,
    requireAuth,
    requireAuthenticatedUser
};
