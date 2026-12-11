import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import AppError from '../utils/AppError.js';

/**
 * Verifies a Firebase Authentication ID token without the Admin SDK, as Google documents:
 * RS256 signature by one of Google's securetoken certificates, audience = our project id,
 * issuer = https://securetoken.google.com/<project id>, non-empty subject, auth_time in the past.
 */
const CERTS_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
let certs = { keys: {}, expiresAt: 0 };

async function publicKey(kid) {
  if (!certs.keys[kid] || certs.expiresAt < Date.now()) {
    const response = await fetch(CERTS_URL, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new AppError('Google sign-in is temporarily unavailable. Please try again.', 503);
    const data = await response.json();
    const maxAge = Number(/max-age=(\d+)/.exec(response.headers.get('cache-control') ?? '')?.[1] ?? 3600);
    certs = { keys: data, expiresAt: Date.now() + maxAge * 1000 };
  }
  const pem = certs.keys[kid];
  return pem ? new crypto.X509Certificate(pem).publicKey : null;
}

export const firebaseConfigured = () => Boolean(env.firebaseProjectId);

/** Returns the verified token payload, or throws 401. */
export async function verifyFirebaseIdToken(idToken) {
  const projectId = env.firebaseProjectId;
  if (!projectId) throw new AppError('Google sign-in is not enabled on this store.', 503);
  const decoded = jwt.decode(idToken, { complete: true });
  if (!decoded || decoded.header?.alg !== 'RS256' || !decoded.header.kid) throw new AppError('Invalid sign-in token', 401);
  const key = await publicKey(decoded.header.kid);
  if (!key) throw new AppError('Invalid sign-in token', 401);
  let payload;
  try {
    payload = jwt.verify(idToken, key, {
      algorithms: ['RS256'],
      audience: projectId,
      issuer: `https://securetoken.google.com/${projectId}`,
      clockTolerance: 5,
    });
  } catch {
    throw new AppError('Sign-in token is invalid or expired. Please try again.', 401);
  }
  if (typeof payload.sub !== 'string' || !payload.sub || payload.sub.length > 128) throw new AppError('Invalid sign-in token', 401);
  if (!payload.auth_time || payload.auth_time * 1000 > Date.now() + 5000) throw new AppError('Invalid sign-in token', 401);
  // Only fresh sign-ins: the token must come from a sign-in in the last 5 minutes.
  if (Date.now() - payload.auth_time * 1000 > 5 * 60 * 1000) throw new AppError('Sign-in took too long. Please try again.', 401);
  return payload;
}
