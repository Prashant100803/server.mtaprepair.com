import express from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import AdminUser from '../models/AdminUser.js';
import { protectAdmin } from '../middleware/auth.js';
import { JWT_SECRET } from '../config/env.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { staffPasswordProblem } from '../utils/passwordPolicy.js';

// Slow down password guessing against the admin account (per client IP)
const adminLoginLimit = rateLimit({ name: 'admin-login', max: 10, windowMs: 15 * 60000 });

const router = express.Router();

// Generate Token
const generateToken = (id) => {
  return jwt.sign({ id }, JWT_SECRET, {
    expiresIn: '7d'
  });
};

// Admin Login
router.post('/login', adminLoginLimit, async (req, res) => {
  try {
    const { username, password } = req.body;

    if (!username || !password) {
      return res.status(400).json({ message: 'Please provide username and password' });
    }

    const admin = await AdminUser.findOne({
      $or: [{ username: username.toLowerCase() }, { email: username.toLowerCase() }]
    });

    if (!admin) {
      return res.status(401).json({ message: 'Invalid credentials' });
    }

    const isMatch = await admin.comparePassword(password);
    if (!isMatch) {
      return res.status(401).json({ message: 'Invalid credentials' });
    }

    res.json({
      _id: admin._id,
      username: admin.username,
      email: admin.email,
      name: admin.name,
      role: admin.role,
      token: generateToken(admin._id)
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Get current admin profile
router.get('/me', protectAdmin, async (req, res) => {
  res.json(req.admin);
});

// Update password
// Account changes by the signed-in admin (password confirmation required, rate-limited)
const accountChangeLimit = rateLimit({ name: 'admin-account-change', max: 10, windowMs: 15 * 60000, key: (r) => String(r.admin?._id || r.ip) });

router.put('/change-password', protectAdmin, accountChangeLimit, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    const admin = await AdminUser.findById(req.admin._id);

    if (typeof currentPassword !== 'string' || !(await admin.comparePassword(currentPassword))) {
      return res.status(400).json({ message: 'Current password incorrect' });
    }
    const pwProblem = staffPasswordProblem(newPassword);
    if (pwProblem) return res.status(400).json({ message: pwProblem });

    admin.password = await bcrypt.hash(newPassword, 12);
    admin.passwordChangedAt = new Date(); // older tokens (other devices) stop working
    await admin.save();

    // Fresh token so the device that made the change stays signed in
    const token = jwt.sign({ id: admin._id }, JWT_SECRET, { expiresIn: '7d' });
    res.json({ message: 'Password updated successfully', token });
  } catch (error) {
    console.error('Admin password change error:', error);
    res.status(500).json({ message: 'Could not change the password. Please try again.' });
  }
});

// Change the admin's own username (used to sign in). Requires the current password.
router.put('/change-username', protectAdmin, accountChangeLimit, async (req, res) => {
  try {
    const { currentPassword, newUsername } = req.body || {};
    const admin = await AdminUser.findById(req.admin._id);
    if (typeof currentPassword !== 'string' || !(await admin.comparePassword(currentPassword))) {
      return res.status(400).json({ message: 'Current password incorrect' });
    }
    const username = String(newUsername || '').trim().toLowerCase();
    if (!/^[a-z0-9._-]{3,30}$/.test(username)) {
      return res.status(400).json({ message: 'Username must be 3-30 characters: letters, numbers, dot, dash or underscore.' });
    }
    if (username === admin.username) return res.status(400).json({ message: 'That is already your username.' });
    // Must not clash with another admin's username or email (both can be used to sign in)
    if (await AdminUser.exists({ _id: { $ne: admin._id }, $or: [{ username }, { email: username }] })) {
      return res.status(409).json({ message: 'That username is not available.' });
    }
    admin.username = username;
    await admin.save();
    res.json({ message: 'Username updated. Use it the next time you sign in.', admin: { _id: admin._id, username: admin.username, email: admin.email, name: admin.name, role: admin.role } });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: 'That username is not available.' });
    console.error('Admin username change error:', error);
    res.status(500).json({ message: 'Could not change the username. Please try again.' });
  }
});

export default router;
