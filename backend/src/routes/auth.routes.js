import { Router } from 'express';
import { login, logout, me, changePassword, passwordPolicy } from '../controllers/auth.controller.js';
import { requireAuth } from '../middleware/auth.js';
const router = Router();
router.get('/password-policy', passwordPolicy); router.post('/login', login); router.post('/logout', logout); router.get('/me', requireAuth, me); router.post('/change-password', requireAuth, changePassword);
export default router;
