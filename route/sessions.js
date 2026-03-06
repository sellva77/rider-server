import express from 'express';
import { authenticate } from '../midleware/auth.js';
import {
    createSession, joinSession, getSession,
    startSession, endSession, leaveSession, getMyActiveSessions, getRideHistory
} from '../controler/sessionController.js';

const router = express.Router();

router.get('/my', authenticate, getMyActiveSessions);
router.get('/history', authenticate, getRideHistory);
router.post('/create', authenticate, createSession);
router.post('/join/:code', authenticate, joinSession);
router.get('/:id', authenticate, getSession);
router.post('/:id/start', authenticate, startSession);
router.post('/:id/end', authenticate, endSession);
router.post('/:id/leave', authenticate, leaveSession);

export default router;

