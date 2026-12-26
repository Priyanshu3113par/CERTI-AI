const express = require('express');
const { registerUser, loginUser } = require('../services/auth.service');
const { requireAuthenticatedUser } = require('../middleware/auth.middleware');

function createAuthRouter(deps = {}) {
    const router = express.Router();

    router.post('/auth/register', async (req, res, next) => {
        try {
            const result = await registerUser(req.body || {}, deps);
            res.status(201).json(result);
        } catch (err) {
            next(err);
        }
    });

    router.post('/auth/login', async (req, res, next) => {
        try {
            const result = await loginUser(req.body || {}, deps);
            res.json(result);
        } catch (err) {
            next(err);
        }
    });

    router.get('/auth/me', requireAuthenticatedUser(deps), (req, res) => {
        res.json({ user: req.user });
    });

    return router;
}

module.exports = {
    createAuthRouter
};
