import './config/env.js'; // must be first: loads .env and validates JWT_SECRET
import { connectDB } from './config/db.js';
import { installProcessHandlers } from './services/monitoring.js';
import { createServerApp } from './app.js';

// Record crashed promises / uncaught exceptions (and exit cleanly in production)
installProcessHandlers();

const { server, io } = createServerApp();

// ---------------------------------------------------------------- graceful shutdown
// On deploy/restart (SIGTERM/SIGINT, or PM2's "shutdown" message on Windows): stop accepting new
// connections, let in-flight requests finish, close sockets and the database, then exit.
let shuttingDown = false;
async function shutdown(reason) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[shutdown] ${reason}: closing server...`);
  const force = setTimeout(() => { console.error('[shutdown] timed out, forcing exit'); process.exit(1); }, 8000);
  force.unref();
  try {
    io.close();
    if (server.listening) await new Promise((resolve) => server.close(resolve));
    const { default: mongoose } = await import('mongoose');
    if (mongoose.connection.readyState !== 0) await mongoose.connection.close();
    console.log('[shutdown] closed cleanly');
    process.exit(0);
  } catch (err) {
    console.error('[shutdown] error during shutdown:', err.message);
    process.exit(1);
  }
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('message', (msg) => { if (msg === 'shutdown') shutdown('shutdown message'); });

// Keep top-level module evaluation synchronous (no top-level await) so Node loaders that
// use CJS require() (such as Hostinger LiteSpeed lsnode.js) can load src/index.js cleanly,
// while still awaiting MongoDB connection before opening the HTTP listener.
async function startServer() {
  await connectDB();
  if (shuttingDown) return;
  const PORT = process.env.PORT || 5000;
  server.listen(PORT, () => {
    console.log(`🚀 Mtap API Server with Real-Time Tracking & Socket.IO running on port ${PORT} (http://localhost:${PORT})`);
  });
}

startServer().catch((err) => {
  console.error('[startup] Fatal error starting MTap server:', err);
  process.exit(1);
});
