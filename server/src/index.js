const http = require('http');
const path = require('path');
const fs = require('fs');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const cookieParser = require('cookie-parser');

const { createConfig } = require('./config');
const { initDatabase } = require('./db');
const { getLanAddresses } = require('./utils/network');
const { createAuthMiddleware } = require('./middleware/auth');
const { attachSocketServer } = require('./socket');
const { createPublicRouter } = require('./routes/public');
const { createAuthRouter } = require('./routes/auth');
const { createStudentRouter } = require('./routes/student');
const { createAdminRouter } = require('./routes/admin');

function createApp(overrideEnv = {}) {
  Object.assign(process.env, overrideEnv);
  const config = createConfig();
  const db = initDatabase(config);

  const app = express();
  const httpServer = http.createServer(app);
  const socketApi = attachSocketServer(httpServer, db, config);
  const authMiddleware = createAuthMiddleware(db, config);

  app.set('trust proxy', config.TRUST_PROXY);
  app.disable('x-powered-by');

  // Offline-first security headers (no external CDNs; allows blob/self PDF iframe previews & WS)
  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:', 'blob:'],
          mediaSrc: ["'self'", 'blob:'],
          fontSrc: ["'self'", 'data:'],
          connectSrc: ["'self'", 'ws:', 'wss:'],
          frameSrc: ["'self'", 'blob:'],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
        },
      },
      crossOriginEmbedderPolicy: false,
      crossOriginResourcePolicy: { policy: 'same-origin' },
    })
  );

  app.use(
    cors({
      origin: true,
      credentials: true,
      exposedHeaders: ['Content-Disposition', 'X-Preview-Truncated', 'X-Preview-Total-Bytes'],
    })
  );
  app.use(cookieParser());
  app.use(express.json({ limit: '5mb' }));
  app.use(express.urlencoded({ extended: true, limit: '5mb' }));

  // Mount API routes
  app.use('/api', createPublicRouter(db));
  app.use('/api', createAuthRouter(db, config, authMiddleware, socketApi));
  app.use('/api', createStudentRouter(db, config, authMiddleware, socketApi));
  app.use('/api', createAdminRouter(db, config, authMiddleware, socketApi));

  // Unknown API route handler
  app.use('/api', (req, res) => {
    res.status(404).json({ error: `API endpoint not found: ${req.method} ${req.originalUrl}` });
  });

  // Serve compiled Vite React production bundle directly on single-command startup
  if (fs.existsSync(config.CLIENT_DIST_DIR)) {
    app.use(
      express.static(config.CLIENT_DIST_DIR, {
        index: 'index.html',
        maxAge: '1h',
      })
    );
    app.get('*', (req, res) => {
      res.sendFile(path.join(config.CLIENT_DIST_DIR, 'index.html'));
    });
  } else {
    app.get('*', (req, res) => {
      res.status(503).send(
        'Frontend build not found. Run "npm run build" before starting the production server.'
      );
    });
  }

  // Global error handler
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    console.error('[Server Error]', err?.message || err);
    return res.status(err.statusCode || 500).json({
      error: err.message || 'Internal server error',
    });
  });

  return { app, httpServer, db, config, socketApi };
}

if (require.main === module) {
  const { httpServer, db, config } = createApp();

  httpServer.listen(config.PORT, config.HOST, () => {
    const lanAddrs = getLanAddresses();
    console.log('');
    console.log('==============================================================');
    console.log('  College Computer Lab Examination Portal (Production Mode)  ');
    console.log('==============================================================');
    console.log(`  Local URL:     http://localhost:${config.PORT}`);
    if (lanAddrs.length > 0) {
      for (const a of lanAddrs) {
        console.log(`  LAN URL (${a.interface}): http://${a.address}:${config.PORT}`);
      }
    }
    console.log(`  Admin Portal:  http://localhost:${config.PORT}/admin/login`);
    console.log(`  SQLite DB:     ${config.DB_PATH}`);
    console.log(`  File Storage:  ${config.STORAGE_DIR}`);
    console.log('==============================================================');
    console.log('');
  });

  const shutdown = (signal) => {
    console.log(`\nReceived ${signal}. Closing server and SQLite database...`);
    httpServer.close(() => {
      try {
        db.close();
      } catch {
        // ignore
      }
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 5000);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

module.exports = { createApp };
