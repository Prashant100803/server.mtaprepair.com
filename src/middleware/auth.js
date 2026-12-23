import jwt from 'jsonwebtoken';
import AdminUser from '../models/AdminUser.js';
import Technician from '../models/Technician.js';

import { JWT_SECRET } from '../config/env.js';

// A token is revoked when it was issued before the account's last password change.
// (JWT iat has 1-second precision, so compare in whole seconds.)
export const tokenIssuedBeforePasswordChange = (decoded, user) =>
  !!user?.passwordChangedAt && (decoded.iat || 0) < Math.floor(user.passwordChangedAt.getTime() / 1000);

export const protectAdmin = async (req, res, next) => {
  let token;

  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
    try {
      token = req.headers.authorization.split(' ')[1];
      const decoded = jwt.verify(token, JWT_SECRET);
      
      const admin = await AdminUser.findById(decoded.id).select('-password');
      if (!admin || decoded.role === 'technician') {
        return res.status(401).json({ message: 'Not authorized, admin not found' });
      }
      if (tokenIssuedBeforePasswordChange(decoded, admin)) {
        return res.status(401).json({ message: 'Your password was changed. Please sign in again.' });
      }

      req.admin = admin;
      return next();
    } catch (error) {
      console.error('Auth token error:', error.message);
      return res.status(401).json({ message: 'Not authorized, token failed or expired' });
    }
  }

  if (!token) {
    return res.status(401).json({ message: 'Not authorized, no token provided' });
  }
};

export const protectTechnician = async (req, res, next) => {
  let token;

  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
    try {
      token = req.headers.authorization.split(' ')[1];
      const decoded = jwt.verify(token, JWT_SECRET);
      
      const technician = await Technician.findById(decoded.id).select('-password');
      if (!technician || !technician.isActive || decoded.role !== 'technician') {
        return res.status(401).json({ message: 'Not authorized as active technician' });
      }
      if (tokenIssuedBeforePasswordChange(decoded, technician)) {
        return res.status(401).json({ message: 'Your password was changed. Please sign in again.' });
      }

      req.technician = technician;
      return next();
    } catch (error) {
      console.error('Technician token error:', error.message);
      return res.status(401).json({ message: 'Not authorized, invalid or expired technician token' });
    }
  }

  if (!token) {
    return res.status(401).json({ message: 'Not authorized, technician token required' });
  }
};
