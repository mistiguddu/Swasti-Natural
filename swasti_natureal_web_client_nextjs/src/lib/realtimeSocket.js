'use client';

import { SESSION_KEY } from '../api.js';

/**
 * One shared socket.io connection for live admin settings. Same origin (/api/v1/socket.io),
 * carried by the web client's /api proxy; authenticated with the admin session token.
 */
let socketPromise = null;
let users = 0;

export async function acquireAdminSocket() {
  users += 1;
  socketPromise ??= import('socket.io-client').then(({ io }) => io({
    path: '/api/v1/socket.io',
    addTrailingSlash: false, // Next.js would redirect the trailing-slash form
    // Polling first: it always works through the proxy; upgrades to WebSocket when possible.
    transports: ['polling', 'websocket'],
    auth: (send) => send({ token: sessionStorage.getItem(SESSION_KEY) ?? '' }),
    reconnectionDelayMax: 10000,
  }));
  return socketPromise;
}

/** Closes the connection when the last page using it is gone. */
export async function releaseAdminSocket() {
  users = Math.max(0, users - 1);
  if (users || !socketPromise) return;
  const socket = await socketPromise;
  socketPromise = null;
  socket.disconnect();
}
