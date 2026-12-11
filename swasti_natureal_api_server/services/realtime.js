import { Server } from 'socket.io';
import User from '../models/User.js';
import { verifyAccessToken } from '../utils/jwt.js';
import { httpCorsOptions } from '../config/security.js';
import { hasPermission, isReadOnly } from '../config/roles.js';
import { getConfigDocument } from './automation-config.js';
import { businessHoursUpdateSchema } from '../middlewares/automation-schemas.js';

/**
 * socket.io for live dashboard settings. Served under /api/v1/socket.io so the web client's
 * existing /api proxy carries it (the API address stays private). Staff only:
 * every connection and every change is checked against the user's current account.
 */
export const SOCKET_PATH = '/api/v1/socket.io';
const AUTOMATION_ROOM = 'automation';
let io = null;

async function loadStaff(token) {
  const payload = verifyAccessToken(token);
  const user = await User.findById(payload.sub);
  if (!user || !user.isActive) throw new Error('Account is unavailable');
  return user;
}

/** Sends the latest Automation System settings to every open dashboard (optionally except one socket). */
export function broadcastAutomationSystem(system, exceptSocketId) {
  if (!io) return;
  const target = exceptSocketId ? io.to(AUTOMATION_ROOM).except(exceptSocketId) : io.to(AUTOMATION_ROOM);
  target.emit('automation:system', { system });
}

export function initRealtime(httpServer) {
  io = new Server(httpServer, {
    path: SOCKET_PATH,
    // No trailing slash: the web client (Next.js) redirects '/socket.io/' → '/socket.io', which breaks polling.
    addTrailingSlash: false,
    cors: { origin: httpCorsOptions.origin, credentials: false },
    maxHttpBufferSize: 16 * 1024, // settings only; nothing large
    serveClient: false,
  });

  // Handshake: a valid admin session token with permission to manage automation.
  io.use(async (socket, next) => {
    try {
      const user = await loadStaff(String(socket.handshake.auth?.token ?? ''));
      if (!hasPermission(user, 'automation.manage')) return next(new Error('Forbidden'));
      socket.data.userId = user.id;
      return next();
    } catch {
      return next(new Error('Unauthorized'));
    }
  });

  io.on('connection', (socket) => {
    socket.join(AUTOMATION_ROOM);
    let recent = [];

    socket.on('automation:hours:update', async (payload, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      // At most 20 changes per 10 seconds from one dashboard.
      const now = Date.now();
      recent = recent.filter((time) => now - time < 10000);
      if (recent.length >= 20) return reply({ ok: false, error: 'Too many changes. Please wait a moment.' });
      recent.push(now);

      try {
        // Re-check the account on every change (it may have been disabled or made read-only).
        const user = await User.findById(socket.data.userId);
        if (!user?.isActive || !hasPermission(user, 'automation.manage')) {
          reply({ ok: false, error: 'You no longer have access.' });
          return socket.disconnect(true);
        }
        if (isReadOnly(user)) return reply({ ok: false, error: 'Your account is read-only. You can view the dashboard but cannot make changes.' });

        const parsed = businessHoursUpdateSchema.safeParse(payload);
        if (!parsed.success) return reply({ ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid business hours' });

        const doc = await getConfigDocument();
        doc.set('system', { ...doc.toObject().system, ...parsed.data });
        await doc.save();
        const { system } = doc.toObject();
        reply({ ok: true, system, savedAt: new Date().toISOString() });
        broadcastAutomationSystem(system, socket.id);
      } catch (error) {
        console.error('[socket] hours update failed:', error.message);
        reply({ ok: false, error: 'Could not save. Please try again.' });
      }
      return undefined;
    });
  });

  return io;
}
