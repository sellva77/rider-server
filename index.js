import 'dotenv/config';
import express from 'express';
import http from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import { authenticateSocket } from './midleware/auth.js';
import socketHandler from './lib/socketHandler.js';
import authRoutes from './route/auth.js';
import sessionRoutes from './route/sessions.js';

const app = express();
const server = http.createServer(app);

// Parse allowed origins (supports comma-separated list in CLIENT_URL)
const allowedOrigins = (process.env.CLIENT_URL || 'http://localhost:5173')
  .split(',')
  .map(o => o.trim())
  .filter(Boolean);

const corsOrigin = allowedOrigins.length === 1 ? allowedOrigins[0] : allowedOrigins;

const io = new Server(server, {
  cors: {
    origin: corsOrigin,
    methods: ['GET', 'POST'],
    credentials: true
  },
  transports: ['websocket', 'polling']
});

// Middleware
app.use(cors({
  origin: corsOrigin,
  credentials: true
}));
app.use(express.json());

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date(), service: 'RiderConnect API' });
});

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/sessions', sessionRoutes);

// 404 handler
app.use((req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

// Error handler
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ error: 'Internal server error' });
});

// Socket.io auth middleware
io.use(authenticateSocket);

// Socket handlers
socketHandler(io);

const PORT = process.env.PORT || 5000;
server.listen(PORT, () => {
  console.log(`
🏍️  RiderConnect Server Running!
🌐  Port: ${PORT}
📡  Socket.IO: Ready
🗄️  Database: PostgreSQL
  `);
});

export { app, server };
