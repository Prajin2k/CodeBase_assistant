import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import User from '../models/User.js';
import Repository from '../models/Repository.js';

export const protect = async (req, res, next) => {
  let token;

  if (
    req.headers.authorization &&
    req.headers.authorization.startsWith('Bearer')
  ) {
    try {
      // Get token from header
      token = req.headers.authorization.split(' ')[1];

      // Verify token
      const decoded = jwt.verify(token, process.env.JWT_SECRET);

      // Get user from the token, attach to request
      req.user = await User.findById(decoded.id).select('-password');
      if (!req.user) {
        return res.status(401).json({ message: 'Not authorized, user not found' });
      }

      return next();
    } catch (error) {
      console.error('JWT Verification Error:', error.message);
      return res.status(401).json({ message: 'Not authorized, token failed' });
    }
  }

  if (!token) {
    return res.status(401).json({ message: 'Not authorized, no token provided' });
  }
};

/**
 * Validates MongoDB ObjectId and verifies that req.user owns the target repository.
 * Attaches the loaded repository document to req.repository.
 */
export const authorizeRepoOwner = (paramName = 'id') => async (req, res, next) => {
  try {
    const repoId = req.params[paramName];

    if (!repoId || !mongoose.Types.ObjectId.isValid(repoId)) {
      return res.status(400).json({ message: 'Invalid repository ID' });
    }

    const repository = await Repository.findById(repoId);
    if (!repository) {
      return res.status(404).json({ message: 'Repository not found' });
    }

    if (repository.owner.toString() !== req.user._id.toString()) {
      return res.status(403).json({ message: 'Not authorized to access this repository' });
    }

    req.repository = repository;
    return next();
  } catch (error) {
    console.error('Repository authorization error:', error.message);
    return res.status(500).json({ message: 'Failed to authorize repository access' });
  }
};
