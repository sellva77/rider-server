import express from 'express';
import { register, login, getProfile, updateProfile } from '../controler/authController.js';
import { authenticate } from '../midleware/auth.js';

const router = express.Router();

router.post('/register', register);
router.post('/login', login);
router.get('/profile', authenticate, getProfile);
router.put('/profile', authenticate, updateProfile);

export default router;
