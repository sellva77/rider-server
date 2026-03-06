import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { query } from '../db/db.js';

const AVATAR_COLORS = ['#FF6B00', '#FF3B3B', '#00C49F', '#0088FE', '#FFBB28', '#FF8042', '#A28CFF', '#FF6B9D'];

export const register = async (req, res) => {
    try {
        const { username, full_name, password, phone, bike_model, emergency_contact } = req.body;

        if (!username || !full_name || !password) {
            return res.status(400).json({ error: 'Username, full name, and password are required' });
        }

        if (password.length < 6) {
            return res.status(400).json({ error: 'Password must be at least 6 characters' });
        }

        const existing = await query('SELECT id FROM users WHERE username = $1', [username.toLowerCase()]);
        if (existing.rows.length > 0) {
            return res.status(409).json({ error: 'Username already taken' });
        }

        const password_hash = await bcrypt.hash(password, 10);
        const avatar_color = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];

        const result = await query(
            `INSERT INTO users (username, full_name, password_hash, phone, bike_model, avatar_color, emergency_contact)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, username, full_name, bike_model, avatar_color, phone`,
            [username.toLowerCase(), full_name, password_hash, phone, bike_model, avatar_color, emergency_contact]
        );

        const user = result.rows[0];
        const token = jwt.sign({ userId: user.id }, process.env.JWT_SECRET, { expiresIn: '7d' });

        res.status(201).json({ token, user });
    } catch (err) {
        console.error('Register error:', err);
        res.status(500).json({ error: 'Registration failed' });
    }
};

export const login = async (req, res) => {
    try {
        const { username, password } = req.body;
        if (!username || !password) {
            return res.status(400).json({ error: 'Username and password required' });
        }

        const result = await query('SELECT * FROM users WHERE username = $1', [username.toLowerCase()]);
        if (result.rows.length === 0) {
            return res.status(401).json({ error: 'Invalid username or password' });
        }

        const user = result.rows[0];
        const valid = await bcrypt.compare(password, user.password_hash);
        if (!valid) {
            return res.status(401).json({ error: 'Invalid username or password' });
        }

        const token = jwt.sign({ userId: user.id }, process.env.JWT_SECRET, { expiresIn: '7d' });
        const { password_hash, ...safeUser } = user;

        res.json({ token, user: safeUser });
    } catch (err) {
        console.error('Login error:', err);
        res.status(500).json({ error: 'Login failed' });
    }
};

export const getProfile = async (req, res) => {
    res.json({ user: req.user });
};

export const updateProfile = async (req, res) => {
    try {
        const { full_name, phone, bike_model, emergency_contact } = req.body;
        const result = await query(
            `UPDATE users SET full_name=$1, phone=$2, bike_model=$3, emergency_contact=$4
       WHERE id=$5 RETURNING id, username, full_name, bike_model, avatar_color, phone, emergency_contact`,
            [full_name, phone, bike_model, emergency_contact, req.user.id]
        );
        res.json({ user: result.rows[0] });
    } catch (err) {
        console.error('Update profile error:', err);
        res.status(500).json({ error: 'Update failed' });
    }
};
