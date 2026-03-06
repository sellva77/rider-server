import { query } from '../db/db.js';

const riderLocations = new Map(); // sessionId -> Map(userId -> locationData)
const activeRooms = new Map(); // sessionId -> Set(socketId)

export default (io) => {
    io.on('connection', (socket) => {
        const user = socket.user;
        console.log(`✅ Connected: ${user.username} (${socket.id})`);

        // Join a ride session room
        socket.on('join_session', async ({ sessionId }) => {
            try {
                // Verify membership
                const memberCheck = await query(
                    `SELECT sm.role, rs.status, rs.name, rs.leader_id
           FROM session_members sm
           JOIN ride_sessions rs ON sm.session_id = rs.id
           WHERE sm.session_id = $1 AND sm.user_id = $2 AND sm.is_active = TRUE`,
                    [sessionId, user.id]
                );

                if (memberCheck.rows.length === 0) {
                    socket.emit('error', { message: 'Not a member of this session' });
                    return;
                }

                const { role, status, name } = memberCheck.rows[0];
                socket.join(sessionId);
                socket.currentSession = sessionId;
                socket.userRole = role;

                // Track active rooms
                if (!activeRooms.has(sessionId)) activeRooms.set(sessionId, new Set());
                activeRooms.get(sessionId).add(socket.id);

                // Send current locations to joining user
                const locations = riderLocations.get(sessionId);
                if (locations) {
                    socket.emit('all_locations', Object.fromEntries(locations));
                }

                // Get recent messages
                const messages = await query(
                    `SELECT m.*, u.username, u.full_name, u.avatar_color
           FROM messages m JOIN users u ON m.user_id = u.id
           WHERE m.session_id = $1 ORDER BY m.created_at DESC LIMIT 50`,
                    [sessionId]
                );
                socket.emit('message_history', messages.rows.reverse());

                // Get current members
                const members = await query(
                    `SELECT sm.role, u.id, u.username, u.full_name, u.bike_model, u.avatar_color
           FROM session_members sm JOIN users u ON sm.user_id = u.id
           WHERE sm.session_id = $1 AND sm.is_active = TRUE`,
                    [sessionId]
                );
                socket.emit('members_update', members.rows);

                // Notify others
                io.to(sessionId).emit('rider_joined', {
                    userId: user.id,
                    username: user.username,
                    full_name: user.full_name,
                    avatar_color: user.avatar_color,
                    role
                });

                // System message
                io.to(sessionId).emit('system_message', {
                    content: `${user.full_name} joined the ride`,
                    timestamp: new Date()
                });

                socket.emit('session_joined', { sessionId, role, status, name });
                console.log(`${user.username} joined session ${sessionId} as ${role}`);
            } catch (err) {
                console.error('join_session error:', err);
                socket.emit('error', { message: 'Failed to join session' });
            }
        });

        // Location update
        socket.on('location_update', async ({ sessionId, latitude, longitude, speed, heading, accuracy }) => {
            if (!sessionId || !latitude || !longitude) return;

            const locationData = {
                userId: user.id,
                username: user.username,
                full_name: user.full_name,
                avatar_color: user.avatar_color,
                role: socket.userRole,
                latitude,
                longitude,
                speed: speed || 0,
                heading: heading || 0,
                accuracy,
                timestamp: new Date()
            };

            // Update in-memory map
            if (!riderLocations.has(sessionId)) riderLocations.set(sessionId, new Map());
            riderLocations.get(sessionId).set(user.id, locationData);

            // Broadcast to all in session except sender
            socket.to(sessionId).emit('location_update', locationData);

            // Save to DB every 10 seconds (throttled by client)
            try {
                await query(
                    `INSERT INTO location_history (session_id, user_id, latitude, longitude, speed, heading, accuracy)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
                    [sessionId, user.id, latitude, longitude, speed || 0, heading || 0, accuracy]
                );
            } catch (err) {
                // Non-critical, just log
                console.error('Location save error:', err.message);
            }
        });

        // Send message
        socket.on('send_message', async ({ sessionId, content, message_type = 'text' }) => {
            if (!sessionId || !content) return;

            try {
                const result = await query(
                    `INSERT INTO messages (session_id, user_id, content, message_type)
           VALUES ($1, $2, $3, $4) RETURNING *`,
                    [sessionId, user.id, content, message_type]
                );

                const message = {
                    ...result.rows[0],
                    username: user.username,
                    full_name: user.full_name,
                    avatar_color: user.avatar_color
                };

                io.to(sessionId).emit('new_message', message);
            } catch (err) {
                console.error('Message error:', err);
                socket.emit('error', { message: 'Failed to send message' });
            }
        });

        // SOS Alert
        socket.on('sos_alert', async ({ sessionId, latitude, longitude, message }) => {
            try {
                const result = await query(
                    `INSERT INTO sos_alerts (session_id, user_id, latitude, longitude, message)
           VALUES ($1, $2, $3, $4, $5) RETURNING *`,
                    [sessionId, user.id, latitude, longitude, message || 'EMERGENCY! Need help!']
                );

                const sosData = {
                    alertId: result.rows[0].id,
                    userId: user.id,
                    username: user.username,
                    full_name: user.full_name,
                    avatar_color: user.avatar_color,
                    latitude,
                    longitude,
                    message: message || 'EMERGENCY! Need help!',
                    timestamp: new Date()
                };

                // Broadcast to ALL in session including sender
                io.to(sessionId).emit('sos_alert', sosData);

                // Save SOS as message too
                await query(
                    `INSERT INTO messages (session_id, user_id, content, message_type)
           VALUES ($1, $2, $3, 'sos')`,
                    [sessionId, user.id, `🆘 SOS ALERT from ${user.full_name}!`]
                );

                console.log(`🆘 SOS from ${user.username} in session ${sessionId}`);
            } catch (err) {
                console.error('SOS error:', err);
            }
        });

        // Resolve SOS
        socket.on('resolve_sos', async ({ alertId, sessionId }) => {
            try {
                await query(
                    `UPDATE sos_alerts SET is_resolved = TRUE, resolved_at = NOW() WHERE id = $1`,
                    [alertId]
                );
                io.to(sessionId).emit('sos_resolved', { alertId, resolvedBy: user.full_name });
            } catch (err) {
                console.error('Resolve SOS error:', err);
            }
        });

        // WebRTC Signaling for voice
        socket.on('webrtc_offer', ({ targetUserId, offer, sessionId }) => {
            const roomSockets = io.sockets.adapter.rooms.get(sessionId);
            if (roomSockets) {
                for (const socketId of roomSockets) {
                    const targetSocket = io.sockets.sockets.get(socketId);
                    if (targetSocket && targetSocket.user.id === targetUserId) {
                        targetSocket.emit('webrtc_offer', { fromUserId: user.id, fromName: user.full_name, offer });
                        break;
                    }
                }
            }
        });

        socket.on('webrtc_answer', ({ targetUserId, answer, sessionId }) => {
            const roomSockets = io.sockets.adapter.rooms.get(sessionId);
            if (roomSockets) {
                for (const socketId of roomSockets) {
                    const targetSocket = io.sockets.sockets.get(socketId);
                    if (targetSocket && targetSocket.user.id === targetUserId) {
                        targetSocket.emit('webrtc_answer', { fromUserId: user.id, answer });
                        break;
                    }
                }
            }
        });

        socket.on('webrtc_ice_candidate', ({ targetUserId, candidate, sessionId }) => {
            const roomSockets = io.sockets.adapter.rooms.get(sessionId);
            if (roomSockets) {
                for (const socketId of roomSockets) {
                    const targetSocket = io.sockets.sockets.get(socketId);
                    if (targetSocket && targetSocket.user.id === targetUserId) {
                        targetSocket.emit('webrtc_ice_candidate', { fromUserId: user.id, candidate });
                        break;
                    }
                }
            }
        });

        // Push to talk (walkie talkie mode)
        socket.on('ptt_start', ({ sessionId }) => {
            socket.to(sessionId).emit('ptt_start', { userId: user.id, username: user.full_name });
        });

        socket.on('ptt_end', ({ sessionId }) => {
            socket.to(sessionId).emit('ptt_end', { userId: user.id, username: user.full_name });
        });

        // PTT audio chunk relay — broadcast mic audio to all others in session
        socket.on('ptt_audio', ({ sessionId, audio }) => {
            if (!sessionId || !audio) return;
            socket.to(sessionId).emit('ptt_audio', {
                userId: user.id,
                username: user.full_name,
                audio  // ArrayBuffer/Blob chunk
            });
        });

        // Leader controls
        socket.on('start_ride', async ({ sessionId }) => {
            if (socket.userRole !== 'leader') return;
            await query(`UPDATE ride_sessions SET status = 'active', started_at = NOW() WHERE id = $1`, [sessionId]);
            io.to(sessionId).emit('ride_started', { startedAt: new Date() });
            io.to(sessionId).emit('system_message', { content: `🏍️ Ride started! Stay together!`, timestamp: new Date() });
        });

        socket.on('end_ride', async ({ sessionId }) => {
            if (socket.userRole !== 'leader') return;
            await query(`UPDATE ride_sessions SET status = 'ended', ended_at = NOW() WHERE id = $1`, [sessionId]);
            await query(`UPDATE session_members SET is_active = FALSE, left_at = NOW() WHERE session_id = $1`, [sessionId]);
            io.to(sessionId).emit('ride_ended', { endedAt: new Date() });
            riderLocations.delete(sessionId);
        });

        socket.on('update_destination', async ({ sessionId, destination, dest_lat, dest_lon }) => {
            if (socket.userRole !== 'leader') return;
            // Update the DB so late joiners see the new destination
            await query(`UPDATE ride_sessions SET destination = $2, dest_lat = $3, dest_lon = $4 WHERE id = $1`, [sessionId, destination, dest_lat || null, dest_lon || null]);
            // Broadcast to everyone
            io.to(sessionId).emit('destination_updated', { destination, dest_lat, dest_lon });
            // Let them know via a system message
            io.to(sessionId).emit('system_message', { content: `📍 Destination updated to: ${destination}`, timestamp: new Date() });
        });

        // Quick emoji reactions
        socket.on('quick_reaction', ({ sessionId, reaction }) => {
            io.to(sessionId).emit('quick_reaction', {
                userId: user.id,
                username: user.full_name,
                reaction,
                timestamp: new Date()
            });
        });

        // Disconnect
        socket.on('disconnect', async () => {
            console.log(`❌ Disconnected: ${user.username}`);

            const sessionId = socket.currentSession;
            if (sessionId) {
                // Remove location
                const locations = riderLocations.get(sessionId);
                if (locations) locations.delete(user.id);

                // Notify others
                socket.to(sessionId).emit('rider_left', { userId: user.id, username: user.full_name });
                socket.to(sessionId).emit('system_message', {
                    content: `${user.full_name} disconnected`,
                    timestamp: new Date()
                });

                if (activeRooms.has(sessionId)) {
                    activeRooms.get(sessionId).delete(socket.id);
                }
            }
        });
    });
};
