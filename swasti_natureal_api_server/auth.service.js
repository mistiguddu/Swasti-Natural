import bcrypt from 'bcrypt';
import User from './models/User.js';
import AppError from './utils/AppError.js';
import { createAccessToken } from './utils/jwt.js';
import { createHash, randomBytes } from 'node:crypto';
import { notify } from './services/notification.service.js';
import { env } from './config/env.js';
import { sendMail } from './utils/mailer.js';
import { verifyFirebaseIdToken } from './services/firebase-auth.service.js';

const RESET_TTL_MS = 30 * 60 * 1000;
const hashToken = (token) => createHash('sha256').update(token).digest('hex');

const SALT_ROUNDS = 12;

export async function register({ name, email, password, phone = '' }) {
  const normalizedEmail = email.toLowerCase();
  if (await User.exists({ email: normalizedEmail })) throw new AppError('Email is already registered', 409);
  const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);
  const user = await User.create({ name, email: normalizedEmail, passwordHash, phone });
  await notify({ type: 'customer.registered', title: 'New customer registered', message: `${user.name} (${user.email})`, link: `/customers/${user.id}` });
  return { user, accessToken: createAccessToken(user) };
}

/** Accepts only https photos served by Google or Facebook's image hosts. */
function profilePhoto(value) {
  try {
    const url = new URL(String(value ?? ''));
    if (url.protocol !== 'https:') return '';
    if (/(^|\.)googleusercontent\.com$/.test(url.hostname)) return url.href.replace(/=s\d+-c$/, '=s192-c').slice(0, 1000);
    if (/(^|\.)(fbcdn\.net|fbsbx\.com)$/.test(url.hostname)) return url.href.slice(0, 1000);
    return '';
  } catch {
    return '';
  }
}

/**
 * Facebook photo: the Firebase token only links to a placeholder, so the browser also sends its
 * short-lived Facebook access token. It is used once, only if Facebook confirms it belongs to the
 * same Facebook user as the verified Firebase token.
 */
async function facebookPhoto(accessToken, facebookUserId) {
  if (!accessToken || !facebookUserId) return '';
  try {
    const url = new URL('https://graph.facebook.com/v21.0/me');
    url.searchParams.set('fields', 'id,picture.width(192).height(192)');
    const response = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(8000) });
    if (!response.ok) return '';
    const data = await response.json();
    if (String(data.id) !== String(facebookUserId) || data.picture?.data?.is_silhouette) return '';
    return profilePhoto(data.picture?.data?.url);
  } catch {
    return '';
  }
}

const PROVIDERS = { 'google.com': { key: 'google', label: 'Google' }, 'facebook.com': { key: 'facebook', label: 'Facebook' } };

/**
 * Storefront "Continue with Google / Facebook" (Firebase). The ID token is verified on this server;
 * then the customer is found by Firebase uid, or created. Only Google emails are verified by Google,
 * so only Google may link to an existing account with the same email — Facebook never does (that
 * would let anyone take over an account by putting its email on a Facebook profile).
 * Staff accounts can never sign in this way.
 */
export async function firebaseSignIn({ idToken, facebookAccessToken }) {
  const token = await verifyFirebaseIdToken(idToken);
  const provider = PROVIDERS[token.firebase?.sign_in_provider];
  if (!provider) throw new AppError('This sign-in method is not supported.', 401);
  const email = String(token.email ?? '').toLowerCase();
  const emailTrusted = provider.key === 'google' && token.email_verified === true;
  if (!email) {
    throw new AppError(provider.key === 'facebook'
      ? 'Your Facebook account has no email address. Please continue with Google or create an account with your email.'
      : 'Your Google account has no verified email address.', 401);
  }
  if (provider.key === 'google' && !emailTrusted) throw new AppError('Your Google account has no verified email address.', 401);

  const facebookId = token.firebase?.identities?.['facebook.com']?.[0];
  const avatar = provider.key === 'facebook' ? await facebookPhoto(facebookAccessToken, facebookId) : profilePhoto(token.picture);

  let user = await User.findOne({ firebaseUid: token.sub }).select('+firebaseUid');
  if (!user) {
    const existing = await User.findOne({ email }).select('+firebaseUid');
    if (existing) {
      if (existing.role !== 'user') throw new AppError('This is a staff account. Please sign in through the admin console.', 403);
      if (existing.firebaseUid) throw new AppError('This email is already connected to another sign-in method. Please use that one.', 409);
      if (!emailTrusted) {
        throw new AppError(`An account with ${email} already exists. Sign in with your email and password (or Google) instead.`, 409);
      }
      user = existing; // Google-verified email: safe to connect to the existing customer account
    }
  }
  if (user && user.role !== 'user') throw new AppError('This is a staff account. Please sign in through the admin console.', 403);
  if (user && !user.isActive) throw new AppError('This account is disabled. Please contact the store.', 403);

  if (!user) {
    const name = String(token.name ?? '').trim().slice(0, 80);
    // No password: a random one nobody knows (they can set one later with "Forgot password").
    const passwordHash = await bcrypt.hash(randomBytes(32).toString('hex'), SALT_ROUNDS);
    try {
      user = await User.create({ name: name.length >= 2 ? name : email.split('@')[0].slice(0, 80).padEnd(2, '_'), email, passwordHash, firebaseUid: token.sub, authProviders: [provider.key], avatar });
    } catch (error) {
      if (error.code === 11000) throw new AppError('Please try again.', 409);
      throw error;
    }
    await notify({ type: 'customer.registered', title: `New customer registered (${provider.label})`, message: `${user.name} (${user.email})`, link: `/customers/${user.id}` });
  } else {
    user.firebaseUid = token.sub;
    if (!user.authProviders.includes(provider.key)) user.authProviders.push(provider.key);
    if (avatar) user.avatar = avatar; // keep the profile photo up to date
  }
  user.lastLoginAt = new Date();
  await user.save();
  return { user, accessToken: createAccessToken(user) };
}

export async function login({ email, password }) {
  const user = await User.findOne({ email: email.toLowerCase() }).select('+passwordHash');
  if (!user || !user.isActive || !(await bcrypt.compare(password, user.passwordHash))) {
    throw new AppError('Email or password is incorrect', 401);
  }
  user.lastLoginAt = new Date();
  await user.save();
  return { user, accessToken: createAccessToken(user) };
}

export async function updateProfile(user, { name, phone, address }) {
  user.set({ name, phone, ...(address ? { address: { ...user.address?.toObject?.(), ...address } } : {}) });
  await user.save();
  return user;
}

export async function changePassword(userId, { currentPassword, newPassword }) {
  const user = await User.findById(userId).select('+passwordHash');
  if (!user || !(await bcrypt.compare(currentPassword, user.passwordHash))) {
    throw new AppError('Current password is incorrect', 400);
  }
  if (currentPassword === newPassword) throw new AppError('Choose a password different from the current one', 400);
  user.passwordHash = await bcrypt.hash(newPassword, SALT_ROUNDS);
  await user.save();
}

const SEED_PASSWORD_MIN_LENGTH = 8;

// Creates a seeded account (superadmin/admin) if its email is not registered yet.
// Never changes the role or password of an existing account.
export async function ensureInitialAccount({ name, email, password, role }) {
  const normalizedEmail = email.toLowerCase();
  const existingUser = await User.findOne({ email: normalizedEmail }).select('role');
  if (existingUser) return existingUser.role === role ? 'already-exists' : 'account-conflict';
  if (!password || password.length < SEED_PASSWORD_MIN_LENGTH) return 'password-required';

  try {
    await User.create({
      name,
      email: normalizedEmail,
      passwordHash: await bcrypt.hash(password, SALT_ROUNDS),
      role,
    });
    return 'created';
  } catch (error) {
    if (error.code === 11000) return 'already-exists';
    throw error;
  }
}

export async function ensureInitialAccounts(accounts) {
  const results = [];
  for (const account of accounts) {
    results.push({ ...account, status: await ensureInitialAccount(account) });
  }
  return results;
}
/**
 * Starts a password reset. Always succeeds (does not reveal whether the email exists).
 * Only customer accounts can reset by email; staff are reset by a super administrator.
 * In development without SMTP the link is returned as `devResetUrl` and logged.
 */
export async function requestPasswordReset(email) {
  const user = await User.findOne({ email: email.toLowerCase(), role: 'user', isActive: true });
  if (!user) return {};
  const token = randomBytes(32).toString('hex');
  user.passwordResetTokenHash = hashToken(token);
  user.passwordResetExpires = new Date(Date.now() + RESET_TTL_MS);
  await user.save();
  const url = `${env.clientUrl}/reset-password?token=${token}`;
  const sent = await sendMail({
    to: user.email,
    subject: 'Reset your password',
    text: `Hello ${user.name},

Use this link to set a new password (valid for 30 minutes):
${url}

If you didn't request this, you can ignore this email.`,
  });
  return !sent && env.nodeEnv === 'development' ? { devResetUrl: url } : {};
}

export async function resetPassword({ token, password }) {
  const user = await User.findOne({
    passwordResetTokenHash: hashToken(token),
    passwordResetExpires: { $gt: new Date() },
  }).select('+passwordResetTokenHash +passwordResetExpires');
  if (!user) throw new AppError('This reset link is invalid or has expired', 400);
  user.passwordHash = await bcrypt.hash(password, SALT_ROUNDS);
  user.passwordResetTokenHash = null;
  user.passwordResetExpires = null;
  await user.save();
}
