import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { connectDB, closeDB } from './config/db.js';
import { validateEnv } from './config/env.js';
import { recoverStaleIndexingJobs } from './rag/ragPipeline.js';
import authRoutes from './routes/auth.js';
import repoRoutes from './routes/repository.js';
import chatRoutes from './routes/chat.js';

dotenv.config();

const DEFAULT_LOCAL_ORIGINS = [
  'http://localhost:3000',
  'http://localhost:5173',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:5173',
];

export const getAllowedOrigins = () => {
  const configured = [
    process.env.FRONTEND_URL,
    ...(process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(',') : []),
  ]
    .map((origin) => (origin || '').trim().replace(/\/+$/, ''))
    .filter(Boolean);

  return new Set([...DEFAULT_LOCAL_ORIGINS, ...configured]);
};

export const createApp = () => {
  const app = express();

  // Trust Render / reverse proxy for accurate client IP in rate limiting
  app.set('trust proxy', 1);

  const allowedOrigins = getAllowedOrigins();

  // Enable CORS with explicit allowlist
  app.use(
    cors({
      origin: (origin, callback) => {
        // Allow requests without Origin header (e.g., curl, server-to-server, same-origin)
        if (!origin) {
          return callback(null, true);
        }
        const normalizedOrigin = origin.replace(/\/+$/, '');
        if (allowedOrigins.has(normalizedOrigin)) {
          return callback(null, true);
        }
        const corsErr = new Error('Not allowed by CORS');
        corsErr.statusCode = 403;
        return callback(corsErr);
      },
      credentials: true,
    })
  );

  // Body Parser Middleware (bounded for folder uploads)
  app.use(express.json({ limit: '15mb' }));
  app.use(express.urlencoded({ limit: '15mb', extended: true }));

  // API Routes
  app.use('/api/auth', authRoutes);
  app.use('/api/repositories', repoRoutes);
  app.use('/api/chat', chatRoutes);

  // Base & Health routes
  app.get('/', (req, res) => {
    res.send('AI Codebase Assistant API is running...');
  });

  app.get('/health', (req, res) => {
    res.status(200).json({
      status: 'ok',
      uptime: Math.floor(process.uptime()),
    });
  });

  app.get('/health/ready', (req, res) => {
    const dbConnected = mongoose.connection.readyState === 1;
    res.status(dbConnected ? 200 : 503).json({
      status: dbConnected ? 'ready' : 'not_ready',
      db: dbConnected ? 'connected' : 'disconnected',
    });
  });

  // Global Error Handler (never leak stack traces or secrets in production)
  app.use((err, req, res, next) => {
    const statusCode =
      err.statusCode || (res.statusCode && res.statusCode !== 200 ? res.statusCode : 500);
    const isProd = process.env.NODE_ENV === 'production';

    res.status(statusCode).json({
      message: isProd && statusCode === 500 ? 'Internal server error' : err.message,
      ...(isProd ? {} : { stack: err.stack }),
    });
  });

  return app;
};

const app = createApp();

if (process.env.NODE_ENV !== 'test') {
  validateEnv();
  connectDB().then(() => recoverStaleIndexingJobs());
  const PORT = process.env.PORT || 5000;
  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on port ${PORT}`);
  });

  const gracefulShutdown = (signal) => {
    console.log(`[Shutdown] Received ${signal}, closing HTTP server and DB connection...`);
    server.close(async () => {
      try {
        await closeDB();
        process.exit(0);
      } catch (err) {
        console.error('[Shutdown Error]:', err.message);
        process.exit(1);
      }
    });
  };

  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
}

export default app;
