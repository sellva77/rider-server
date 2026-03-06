import { query } from '../db/db.js';

export const createSession = async (req, res) => {
    try {
        const { name, start_location, destination, start_lat, start_lon, dest_lat, dest_lon } = req.body;
        if (!name) return res.status(400).json({ error: 'Session name required' });

        // Generate unique 6-char code
        let session_code, exists = true;
        while (exists) {
            session_code = Math.random().toString(36).substring(2, 8).toUpperCase();
            const check = await query('SELECT id FROM ride_sessions WHERE session_code = $1', [session_code]);
            exists = check.rows.length > 0;
        }

        const sessionResult = await query(
            `INSERT INTO ride_sessions (session_code, name, leader_id, start_location, destination, start_lat, start_lon, dest_lat, dest_lon, status, max_riders)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'waiting', 9999) RETURNING *`,
            [session_code, name, req.user.id, start_location, destination, start_lat || null, start_lon || null, dest_lat || null, dest_lon || null]
        );

        const session = sessionResult.rows[0];

        // Add leader as member
        await query(
            `INSERT INTO session_members (session_id, user_id, role) VALUES ($1, $2, 'leader')`,
            [session.id, req.user.id]
        );

        res.status(201).json({ session });
    } catch (err) {
        console.error('Create session error:', err);
        res.status(500).json({ error: 'Failed to create session' });
    }
};

export const joinSession = async (req, res) => {
    try {
        const { code } = req.params;
        const sessionResult = await query(
            `SELECT * FROM ride_sessions WHERE session_code = $1 AND status != 'ended'`,
            [code.toUpperCase()]
        );

        if (sessionResult.rows.length === 0) {
            return res.status(404).json({ error: 'Session not found or has ended' });
        }

        const session = sessionResult.rows[0];

        // Check if already member
        const memberCheck = await query(
            `SELECT * FROM session_members WHERE session_id = $1 AND user_id = $2`,
            [session.id, req.user.id]
        );

        if (memberCheck.rows.length > 0) {
            // Rejoin
            await query(
                `UPDATE session_members SET is_active = TRUE, left_at = NULL WHERE session_id = $1 AND user_id = $2`,
                [session.id, req.user.id]
            );
        } else {
            await query(
                `INSERT INTO session_members (session_id, user_id, role) VALUES ($1, $2, 'rider')`,
                [session.id, req.user.id]
            );
        }

        res.json({ session });
    } catch (err) {
        console.error('Join session error:', err);
        res.status(500).json({ error: 'Failed to join session' });
    }
};

export const getSession = async (req, res) => {
    try {
        const { id } = req.params;
        const sessionResult = await query(`SELECT * FROM ride_sessions WHERE id = $1`, [id]);
        if (sessionResult.rows.length === 0) return res.status(404).json({ error: 'Session not found' });

        const membersResult = await query(
            `SELECT sm.role, sm.joined_at, u.id, u.username, u.full_name, u.bike_model, u.avatar_color
       FROM session_members sm JOIN users u ON sm.user_id = u.id
       WHERE sm.session_id = $1 AND sm.is_active = TRUE`,
            [id]
        );

        const messagesResult = await query(
            `SELECT m.*, u.username, u.full_name, u.avatar_color
       FROM messages m JOIN users u ON m.user_id = u.id
       WHERE m.session_id = $1 ORDER BY m.created_at ASC LIMIT 100`,
            [id]
        );

        res.json({
            session: sessionResult.rows[0],
            members: membersResult.rows,
            messages: messagesResult.rows
        });
    } catch (err) {
        console.error('Get session error:', err);
        res.status(500).json({ error: 'Failed to get session' });
    }
};

export const startSession = async (req, res) => {
    try {
        const { id } = req.params;
        const session = await query(`SELECT * FROM ride_sessions WHERE id = $1 AND leader_id = $2`, [id, req.user.id]);
        if (session.rows.length === 0) return res.status(403).json({ error: 'Not authorized' });

        await query(`UPDATE ride_sessions SET status = 'active', started_at = NOW() WHERE id = $1`, [id]);
        res.json({ message: 'Ride started!' });
    } catch (err) {
        res.status(500).json({ error: 'Failed to start session' });
    }
};

export const endSession = async (req, res) => {
    try {
        const { id } = req.params;
        const session = await query(`SELECT * FROM ride_sessions WHERE id = $1 AND leader_id = $2`, [id, req.user.id]);
        if (session.rows.length === 0) return res.status(403).json({ error: 'Not authorized' });

        await query(`UPDATE ride_sessions SET status = 'ended', ended_at = NOW() WHERE id = $1`, [id]);
        await query(`UPDATE session_members SET is_active = FALSE, left_at = NOW() WHERE session_id = $1`, [id]);
        res.json({ message: 'Ride ended' });
    } catch (err) {
        res.status(500).json({ error: 'Failed to end session' });
    }
};

export const leaveSession = async (req, res) => {
    try {
        const { id } = req.params;
        await query(
            `UPDATE session_members SET is_active = FALSE, left_at = NOW() WHERE session_id = $1 AND user_id = $2`,
            [id, req.user.id]
        );
        res.json({ message: 'Left session' });
    } catch (err) {
        res.status(500).json({ error: 'Failed to leave session' });
    }
};

export const getMyActiveSessions = async (req, res) => {
    try {
        const result = await query(
            `SELECT rs.*, sm.role,
        (SELECT COUNT(*) FROM session_members WHERE session_id = rs.id AND is_active = TRUE) as member_count
       FROM ride_sessions rs
       JOIN session_members sm ON rs.id = sm.session_id
       WHERE sm.user_id = $1 AND sm.is_active = TRUE AND rs.status != 'ended'
       ORDER BY rs.created_at DESC`,
            [req.user.id]
        );
        res.json({ sessions: result.rows });
    } catch (err) {
        res.status(500).json({ error: 'Failed to get sessions' });
    }
};

export const getRideHistory = async (req, res) => {
    try {
        const result = await query(
            `SELECT rs.*,
        sm.role,
        (SELECT COUNT(*) FROM session_members WHERE session_id = rs.id) as total_riders,
        u.full_name as leader_name,
        u.avatar_color as leader_color,
        CASE
          WHEN rs.started_at IS NOT NULL AND rs.ended_at IS NOT NULL
          THEN EXTRACT(EPOCH FROM (rs.ended_at - rs.started_at))
          ELSE NULL
        END as duration_seconds
       FROM ride_sessions rs
       JOIN session_members sm ON rs.id = sm.session_id AND sm.user_id = $1
       JOIN users u ON rs.leader_id = u.id
       WHERE rs.status = 'ended'
       ORDER BY rs.ended_at DESC NULLS LAST
       LIMIT 20`,
            [req.user.id]
        );
        res.json({ history: result.rows });
    } catch (err) {
        console.error('Get ride history error:', err);
        res.status(500).json({ error: 'Failed to get ride history' });
    }
};
