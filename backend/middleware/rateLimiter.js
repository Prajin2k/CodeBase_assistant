import { rateLimit } from 'express-rate-limit';

const createLimiter = ({ windowMs, max, message }) =>
  rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message },
  });

export const authLimiter = createLimiter({
  windowMs: Number(process.env.RATE_LIMIT_AUTH_WINDOW_MS) || 15 * 60 * 1000, // 15 minutes
  max: Number(process.env.RATE_LIMIT_AUTH_MAX) || 20,
  message: 'Too many authentication attempts, please try again later.',
});

export const aiChatLimiter = createLimiter({
  windowMs: Number(process.env.RATE_LIMIT_AI_WINDOW_MS) || 15 * 60 * 1000, // 15 minutes
  max: Number(process.env.RATE_LIMIT_AI_MAX) || 30,
  message: 'Too many AI requests, please wait a few minutes before trying again.',
});

export const uploadLimiter = createLimiter({
  windowMs: Number(process.env.RATE_LIMIT_UPLOAD_WINDOW_MS) || 15 * 60 * 1000, // 15 minutes
  max: Number(process.env.RATE_LIMIT_UPLOAD_MAX) || 15,
  message: 'Too many repository uploads, please try again later.',
});

export const githubImportLimiter = createLimiter({
  windowMs: Number(process.env.RATE_LIMIT_GITHUB_WINDOW_MS) || 15 * 60 * 1000, // 15 minutes
  max: Number(process.env.RATE_LIMIT_GITHUB_MAX) || 15,
  message: 'Too many GitHub import requests, please try again later.',
});
