'use client';

/**
 * Firebase for the storefront only: customers can sign in with Google. Firebase just proves who
 * the customer is; the API server verifies the Firebase ID token and starts the store's own session.
 * Loaded lazily, so pages that never use it don't download the SDK.
 */
const config = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
  measurementId: process.env.NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID,
};

export const firebaseEnabled = Boolean(config.apiKey && config.authDomain && config.projectId && config.appId);

let appPromise = null;
function getFirebaseApp() {
  appPromise ??= import('firebase/app').then(({ getApps, initializeApp }) => {
    const app = getApps()[0] ?? initializeApp(config);
    // Analytics only where the browser supports it (not in private mode / blocked storage).
    if (config.measurementId) {
      import('firebase/analytics').then(({ getAnalytics, isSupported }) => isSupported().then((ok) => ok && getAnalytics(app))).catch(() => {});
    }
    return app;
  });
  return appPromise;
}

const PROVIDER_LABELS = { google: 'Google', facebook: 'Facebook' };

/** Firebase error code → message for the customer ({p} = Google / Facebook). */
const FRIENDLY_ERRORS = {
  'auth/popup-closed-by-user': 'Sign-in was cancelled.',
  'auth/cancelled-popup-request': 'Sign-in was cancelled.',
  'auth/user-cancelled': 'Sign-in was cancelled.',
  'auth/popup-blocked': 'Your browser blocked the sign-in window. Allow pop-ups for this site and try again.',
  'auth/network-request-failed': 'Network error. Check your connection and try again.',
  'auth/unauthorized-domain': 'This website address is not allowed for {p} sign-in yet (Firebase → Authentication → Settings → Authorized domains).',
  'auth/operation-not-allowed': '{p} sign-in is not enabled in Firebase (Authentication → Sign-in method → {p}).',
  'auth/account-exists-with-different-credential': 'This email is already used with another sign-in method. Please use that one (for example Continue with Google).',
  'auth/configuration-not-found': '{p} sign-in is not set up yet. In the Firebase console open Authentication and enable the {p} provider.',
  'auth/invalid-credential': '{p} rejected the sign-in. Check the {p} app settings (App ID / secret and redirect URL) in Firebase.',
  'auth/invalid-api-key': 'The Firebase API key is not valid. Check NEXT_PUBLIC_FIREBASE_API_KEY in the web client .env.',
  'auth/api-key-not-valid.-please-pass-a-valid-api-key.': 'The Firebase API key is not valid. Check NEXT_PUBLIC_FIREBASE_API_KEY in the web client .env.',
  'auth/invalid-app-credential': 'Firebase rejected this website. Check the Firebase web app settings.',
  'auth/web-storage-unsupported': 'Your browser blocks the storage {p} sign-in needs. Allow cookies/site data for this site and try again.',
  'auth/internal-error': '{p} sign-in hit a problem. Check that the {p} provider is enabled in Firebase, then try again.',
};

/**
 * Opens the Google or Facebook sign-in pop-up and returns what the API needs: a short-lived
 * Firebase ID token (+ for Facebook, its access token, used once by the API for the profile photo).
 * The Firebase session is closed right away: the store keeps its own session, not Firebase's.
 */
export async function signInWithProvider(name) {
  const label = PROVIDER_LABELS[name];
  if (!label) throw new Error('Unknown sign-in method.');
  if (!firebaseEnabled) throw new Error(`${label} sign-in is not configured.`);
  const app = await getFirebaseApp();
  const {
    getAuth, GoogleAuthProvider, FacebookAuthProvider, signInWithPopup, signOut, browserSessionPersistence, setPersistence,
  } = await import('firebase/auth');
  const auth = getAuth(app);
  await setPersistence(auth, browserSessionPersistence);
  let provider;
  if (name === 'google') {
    provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
  } else {
    provider = new FacebookAuthProvider();
    provider.addScope('email');
    provider.addScope('public_profile');
  }
  try {
    const result = await signInWithPopup(auth, provider);
    const idToken = await result.user.getIdToken(true);
    const facebookAccessToken = name === 'facebook' ? FacebookAuthProvider.credentialFromResult(result)?.accessToken : undefined;
    return { idToken, ...(facebookAccessToken ? { facebookAccessToken } : {}) };
  } catch (error) {
    // Unknown problems keep Firebase's error code in the message so they can be diagnosed.
    if (typeof console !== 'undefined') console.error('[firebase auth]', error?.code, error?.message);
    const template = FRIENDLY_ERRORS[error?.code] ?? `{p} sign-in failed (${error?.code ?? 'unknown error'}). Please try again.`;
    const friendly = new Error(template.replaceAll('{p}', label));
    friendly.cancelled = ['auth/popup-closed-by-user', 'auth/cancelled-popup-request', 'auth/user-cancelled'].includes(error?.code);
    throw friendly;
  } finally {
    signOut(auth).catch(() => {});
  }
}
