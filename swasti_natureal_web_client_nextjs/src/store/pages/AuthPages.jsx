'use client';

import { useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from '@/router';
import { AlertCircle, CheckCircle2, Eye, EyeOff } from 'lucide-react';
import { storeApi } from '../api.js';
import { useCustomer } from '../context/CustomerAuthContext.jsx';
import { useBranding } from '../../context/BrandingContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { TextField, apiFieldErrors, btn } from '../components/ui.jsx';
import { usePageMeta } from '../lib/helpers.js';
import { firebaseEnabled } from '../lib/firebase.js';

/** Only allow in-site redirects after sign-in. */
const safeNext = (value) => (value && value.startsWith('/') && !value.startsWith('//') ? value : '/account');

function AuthShell({ title, subtitle, children, footer }) {
  const { logoMarkUrl, storeName } = useBranding();
  return (
    <div className="relative overflow-hidden bg-gradient-to-br from-emerald-50 via-white to-amber-50/50 py-12 sm:py-20">
      <div aria-hidden="true" className="absolute -top-32 -left-32 h-96 w-96 rounded-full bg-emerald-200/40 blur-3xl" />
      <div className="relative mx-auto w-full max-w-md px-4">
        <div className="rounded-[2rem] bg-white p-7 shadow-xl shadow-emerald-900/5 ring-1 ring-stone-200/80 sm:p-10">
          <div className="text-center">
            <img src={logoMarkUrl} alt={storeName} className="mx-auto h-16 w-16 rounded-full bg-white object-contain ring-1 ring-emerald-900/10" />
            <h1 className="mt-5 font-serif text-3xl font-semibold text-emerald-950">{title}</h1>
            {subtitle && <p className="mt-2 text-sm text-stone-600">{subtitle}</p>}
          </div>
          <div className="mt-8">{children}</div>
        </div>
        {footer && <p className="mt-6 text-center text-sm text-stone-600">{footer}</p>}
      </div>
    </div>
  );
}

function PasswordField({ label = 'Password', name = 'password', value, onChange, error, autoComplete, hint }) {
  const [show, setShow] = useState(false);
  return (
    <div>
      <label htmlFor={name} className="mb-1.5 block text-sm font-semibold text-stone-700">{label} <span className="text-rose-600">*</span></label>
      <div className="relative">
        <input id={name} name={name} type={show ? 'text' : 'password'} required value={value} onChange={onChange} autoComplete={autoComplete} aria-invalid={Boolean(error)} className={`h-12 w-full rounded-xl border bg-white pr-12 pl-4 text-[15px] outline-none focus:border-emerald-700 focus:ring-4 focus:ring-emerald-700/10 ${error ? 'border-rose-300' : 'border-stone-200'}`} />
        <button type="button" onClick={() => setShow((value) => !value)} aria-label={show ? 'Hide password' : 'Show password'} className="absolute top-1.5 right-1.5 grid h-9 w-9 cursor-pointer place-items-center rounded-lg text-stone-400 hover:bg-stone-100 hover:text-stone-700">{show ? <EyeOff size={17} /> : <Eye size={17} />}</button>
      </div>
      {error ? <p className="mt-1.5 text-xs text-rose-600">{error}</p> : hint && <p className="mt-1.5 text-xs text-stone-500">{hint}</p>}
    </div>
  );
}

const Alert = ({ children, tone = 'error' }) => (
  <div role={tone === 'error' ? 'alert' : 'status'} className={`flex items-start gap-2.5 rounded-xl px-4 py-3 text-sm ring-1 ${tone === 'error' ? 'bg-rose-50 text-rose-800 ring-rose-100' : 'bg-emerald-50 text-emerald-900 ring-emerald-100'}`}>
    {tone === 'error' ? <AlertCircle size={17} className="mt-0.5 shrink-0" /> : <CheckCircle2 size={17} className="mt-0.5 shrink-0" />}<span>{children}</span>
  </div>
);

const GoogleMark = () => (
  <svg viewBox="0 0 48 48" aria-hidden="true" className="h-5 w-5">
    <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
    <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
    <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
    <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
  </svg>
);

const FacebookMark = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" className="h-5 w-5">
    <path fill="#fff" d="M15.12 12.5h-2.37V21H9.25v-8.5H7.5V9.6h1.75V7.73C9.25 5.46 10.21 4 12.97 4h2.3v2.9h-1.44c-1.07 0-1.14.4-1.14 1.15V9.6h2.6l-.17 2.9z" />
  </svg>
);

const SOCIAL = {
  google: { label: 'Google', mark: GoogleMark, className: 'border border-stone-200 bg-white text-stone-800 hover:bg-stone-50' },
  facebook: { label: 'Facebook', mark: FacebookMark, className: 'bg-[#1877F2] text-white hover:bg-[#166FE5]' },
};

/** "Continue with Google / Facebook" (Firebase). Shown only when Firebase is configured. */
function SocialSignIn({ next, verb = 'Continue' }) {
  const { signInWithProvider } = useCustomer();
  const navigate = useNavigate();
  const toast = useToast();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  if (!firebaseEnabled) return null;
  async function run(name) {
    setError('');
    setBusy(name);
    try {
      const user = await signInWithProvider(name);
      toast.success(`Welcome, ${user.name}!`);
      navigate(next, { replace: true });
    } catch (signInError) {
      if (!signInError.cancelled) setError(signInError.message);
    } finally {
      setBusy('');
    }
  }
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        {Object.entries(SOCIAL).map(([name, { label, mark: Mark, className }]) => (
          <button
            key={name}
            type="button"
            onClick={() => run(name)}
            disabled={Boolean(busy)}
            aria-label={`${verb} with ${label}`}
            className={`flex h-12 w-full cursor-pointer items-center justify-center gap-2.5 rounded-xl text-[15px] font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:cursor-wait disabled:opacity-70 ${className}`}
          >
            <Mark /> {busy === name ? 'Connecting…' : label}
          </button>
        ))}
      </div>
      {error && <Alert>{error}</Alert>}
      <div className="flex items-center gap-3 text-xs font-medium tracking-wider text-stone-400 uppercase"><span className="h-px flex-1 bg-stone-200" />or<span className="h-px flex-1 bg-stone-200" /></div>
    </div>
  );
}

export function LoginPage() {
  usePageMeta('Sign in');
  const { signIn, isSignedIn } = useCustomer();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (isSignedIn) return <Navigate to={next} replace />;

  async function submit(event) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      await signIn({ email: form.email.trim(), password: form.password });
      navigate(next, { replace: true });
    } catch (signInError) {
      setError(signInError.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <AuthShell title="Welcome back" subtitle="Sign in to your account to track orders and check out faster." footer={<>New here? <Link to={`/register${params.get('next') ? `?next=${encodeURIComponent(next)}` : ''}`} className="font-semibold text-emerald-800 hover:underline">Create an account</Link></>}>
      <SocialSignIn next={next} />
      <form onSubmit={submit} className="mt-5 space-y-5" noValidate>
        <TextField label="Email" name="email" type="email" autoComplete="email" required value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} />
        <PasswordField value={form.password} autoComplete="current-password" onChange={(event) => setForm({ ...form, password: event.target.value })} />
        <div className="flex justify-end"><Link to="/forgot-password" className="text-sm font-semibold text-emerald-800 hover:underline">Forgot password?</Link></div>
        {error && <Alert>{error}</Alert>}
        <button type="submit" disabled={busy} className={`${btn.primary} h-12 w-full`}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </AuthShell>
  );
}

export function RegisterPage() {
  usePageMeta('Create account');
  const { register, isSignedIn } = useCustomer();
  const toast = useToast();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const [form, setForm] = useState({ name: '', email: '', phone: '', password: '', confirm: '' });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (isSignedIn) return <Navigate to={next} replace />;
  const set = (field) => (event) => setForm({ ...form, [field]: event.target.value });

  async function submit(event) {
    event.preventDefault();
    const local = {};
    if (form.name.trim().length < 2) local.name = 'Please enter your name';
    if (!/^\S+@\S+\.\S+$/.test(form.email)) local.email = 'Enter a valid email';
    if (form.phone && !/^\+?[0-9\s-]{7,20}$/.test(form.phone)) local.phone = 'Enter a valid mobile number';
    if (form.password.length < 8) local.password = 'Use at least 8 characters';
    if (form.password !== form.confirm) local.confirm = 'Passwords don’t match';
    setErrors(local);
    if (Object.keys(local).length) return;
    setError('');
    setBusy(true);
    try {
      await register({ name: form.name.trim(), email: form.email.trim(), phone: form.phone.trim(), password: form.password });
      toast.success('Welcome! Your account has been created.');
      navigate(next, { replace: true });
    } catch (registerError) {
      setErrors(apiFieldErrors(registerError));
      setError(registerError.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <AuthShell title="Create your account" subtitle="Save your details, track orders and keep a wishlist." footer={<>Already have an account? <Link to={`/login${params.get('next') ? `?next=${encodeURIComponent(next)}` : ''}`} className="font-semibold text-emerald-800 hover:underline">Sign in</Link></>}>
      <SocialSignIn next={next} verb="Sign up" />
      <form onSubmit={submit} className="mt-5 space-y-5" noValidate>
        <TextField label="Full name" name="name" autoComplete="name" required value={form.name} onChange={set('name')} error={errors.name} />
        <TextField label="Email" name="email" type="email" autoComplete="email" required value={form.email} onChange={set('email')} error={errors.email} />
        <TextField label="Mobile number" name="phone" type="tel" autoComplete="tel" placeholder="01XXXXXXXXX" value={form.phone} onChange={set('phone')} error={errors.phone} hint="Optional — used for delivery updates." />
        <PasswordField value={form.password} autoComplete="new-password" onChange={set('password')} error={errors.password} hint="At least 8 characters." />
        <PasswordField label="Confirm password" name="confirm" value={form.confirm} autoComplete="new-password" onChange={set('confirm')} error={errors.confirm} />
        {error && !Object.keys(errors).length && <Alert>{error}</Alert>}
        <button type="submit" disabled={busy} className={`${btn.primary} h-12 w-full`}>{busy ? 'Creating account…' : 'Create account'}</button>
      </form>
    </AuthShell>
  );
}

export function ForgotPasswordPage() {
  usePageMeta('Forgot password');
  const [email, setEmail] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      setResult(await storeApi.post('/auth/forgot-password', { email: email.trim() }));
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <AuthShell title="Forgot your password?" subtitle="Enter your email and we’ll send you a link to reset it." footer={<Link to="/login" className="font-semibold text-emerald-800 hover:underline">Back to sign in</Link>}>
      {result ? (
        <div className="space-y-4">
          <Alert tone="success">{result.message}</Alert>
          {result.devResetUrl && (
            <p className="rounded-xl bg-amber-50 px-4 py-3 text-xs text-amber-900 ring-1 ring-amber-200">
              <strong>Development mode:</strong> email isn’t configured, so here is the link: <Link to={new URL(result.devResetUrl).pathname + new URL(result.devResetUrl).search} className="font-semibold break-all underline">reset password</Link>
            </p>
          )}
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-5" noValidate>
          <TextField label="Email" name="email" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
          {error && <Alert>{error}</Alert>}
          <button type="submit" disabled={busy || !email} className={`${btn.primary} h-12 w-full`}>{busy ? 'Sending…' : 'Send reset link'}</button>
        </form>
      )}
    </AuthShell>
  );
}

export function ResetPasswordPage() {
  usePageMeta('Reset password');
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const token = params.get('token') ?? '';
  const [form, setForm] = useState({ password: '', confirm: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event) {
    event.preventDefault();
    if (form.password.length < 8) { setError('Use at least 8 characters'); return; }
    if (form.password !== form.confirm) { setError('Passwords don’t match'); return; }
    setError('');
    setBusy(true);
    try {
      await storeApi.post('/auth/reset-password', { token, password: form.password });
      toast.success('Password updated — please sign in.');
      navigate('/login', { replace: true });
    } catch (resetError) {
      setError(resetError.message);
    } finally {
      setBusy(false);
    }
  }
  if (!/^[a-f0-9]{64}$/.test(token)) {
    return <AuthShell title="Invalid link" subtitle="This password reset link is incomplete or invalid."><Link to="/forgot-password" className={`${btn.primary} h-12 w-full`}>Request a new link</Link></AuthShell>;
  }
  return (
    <AuthShell title="Choose a new password" footer={<Link to="/login" className="font-semibold text-emerald-800 hover:underline">Back to sign in</Link>}>
      <form onSubmit={submit} className="space-y-5" noValidate>
        <PasswordField label="New password" value={form.password} autoComplete="new-password" onChange={(event) => setForm({ ...form, password: event.target.value })} hint="At least 8 characters." />
        <PasswordField label="Confirm new password" name="confirm" value={form.confirm} autoComplete="new-password" onChange={(event) => setForm({ ...form, confirm: event.target.value })} />
        {error && <Alert>{error}</Alert>}
        <button type="submit" disabled={busy} className={`${btn.primary} h-12 w-full`}>{busy ? 'Updating…' : 'Update password'}</button>
      </form>
    </AuthShell>
  );
}

