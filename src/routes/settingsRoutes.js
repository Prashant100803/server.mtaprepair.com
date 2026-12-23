import express from 'express';
import { invalidateShellSettings } from '../services/htmlShell.js';
import Settings from '../models/Settings.js';
import { protectAdmin } from '../middleware/auth.js';

const router = express.Router();

// GET settings (Public)
router.get('/', async (req, res) => {
  try {
    let settings = await Settings.findOne();
    if (!settings) {
      settings = await Settings.create({});
    }
    res.json(settings);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// UPDATE settings (Admin)
router.put('/', protectAdmin, async (req, res) => {
  try {
    let settings = await Settings.findOne();
    if (!settings) {
      settings = new Settings(req.body);
    } else {
      Object.assign(settings, req.body);
    }
    await settings.save();
    invalidateShellSettings(); // home page picks up the new settings immediately
    res.json({ message: 'Settings updated successfully', settings });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

export default router;
