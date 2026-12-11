import http from 'node:http';
import mongoose from 'mongoose';
import app from './app.js';
import { connectDatabase } from './config/database.js';
import { env } from './config/env.js';
import { ensureInitialAccounts } from './auth.service.js';
import { startAutomationJobs } from './services/automation.service.js';
import { initRealtime } from './services/realtime.js';

const httpServer = http.createServer(app);
initRealtime(httpServer);

// Friendly message instead of a crash when another copy of the API already uses the port.
httpServer.on('error', async (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`\nPort ${env.port} is already in use — the API is probably already running (for example with PM2: "npx pm2 status").`);
    console.error('Use the running copy, or stop it first ("npx pm2 stop swasti-api") before starting another one.\n');
  } else {
    console.error('Server error:', error.message);
  }
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});

try {
  await connectDatabase(env.mongodbUri, env.mongodbDatabase);
  const seeded = await ensureInitialAccounts(env.initialAccounts);
  for (const { role, email, status } of seeded) {
    if (status === 'created') console.log(`Initial ${role} created: ${email}`);
    if (status === 'password-required') {
      console.warn(`Initial ${role} not created; set ${role.toUpperCase()}_PASSWORD (8+ characters) in .env.`);
    }
    if (status === 'account-conflict') {
      console.warn(`${email} already exists with a different role; no role or password was changed.`);
    }
  }
  httpServer.listen(env.port, () => {
    console.log(`API listening on port ${env.port} (${env.nodeEnv})`);
    startAutomationJobs();
  });
} catch (error) {
  console.error('Server startup failed:', error.message);
  await mongoose.disconnect();
  process.exitCode = 1;
}

async function shutdown(signal) {
  console.log(`${signal} received; shutting down`);
  if (httpServer.listening) {
    httpServer.close(async (error) => {
      if (error) console.error('HTTP server shutdown failed:', error.message);
      await mongoose.disconnect();
      process.exitCode = error ? 1 : 0;
    });
  } else {
    await mongoose.disconnect();
  }
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));