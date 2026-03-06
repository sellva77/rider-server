import jwt from 'jsonwebtoken';
import { query } from '../db/db.js';

export const authenticate = async (req, res, next) => {
    try {
        const authHeader = req.headers.authorization;
        if (!authHeader || !authHeader.startsWith('Bearer ')) {
            return res.status(401).json({ error: 'No token provided' });
        }

        const token = authHeader.split(' ')[1];
        const decoded = jwt.verify(token, process.env.JWT_SECRET);

        const result = await query('SELECT id, username, full_name, bike_model, avatar_color, phone, emergency_contact FROM users WHERE id = $1', [decoded.userId]);
        if (result.rows.length === 0) {
            return res.status(401).json({ error: 'User not found' });
        }

        req.user = result.rows[0];
        next();
    } catch (err) {
        if (err.name === 'JsonWebTokenError') {
            return res.status(401).json({ error: 'Invalid token' });
        }
        if (err.name === 'TokenExpiredError') {
            return res.status(401).json({ error: 'Token expired' });
        }
        console.error('Auth middleware error:', err);
        res.status(500).json({ error: 'Server error' });
    }
};

export const authenticateSocket = async (socket, next) => {
    try {
        const token = socket.handshake.auth.token;
        if (!token) return next(new Error('No token'));

        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        const result = await query('SELECT id, username, full_name, avatar_color FROM users WHERE id = $1', [decoded.userId]);
        if (result.rows.length === 0) return next(new Error('User not found'));

        socket.user = result.rows[0];
        next();
    } catch (err) {
        next(new Error('Authentication failed'));
    }
};
