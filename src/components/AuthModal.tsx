import React, { useState, useRef } from 'react';
import { auth, rtdb } from '../firebase';
import { signInWithEmailAndPassword, createUserWithEmailAndPassword } from 'firebase/auth';
import { ref, set } from 'firebase/database';
import { showToast } from './Toast';
import { IconRenderer } from './Icons';
import { GoogleSignInButton } from './GoogleSignInButton';
import { motion } from 'motion/react';
import { sanitizeEmail, trimWhitespace, sanitizeUserProfile } from '../utils/sanitizer';
import {
  signInWithGoogle,
  normalizeIndianMobile,
  checkPhoneRegistered,
  initiatePasswordReset,
  mapAuthError,
  sendRegistrationNotificationsOnce,
} from '../services/authService';
import { UserProfile } from '../types';
import { DEFAULT_AVATAR } from '../utils/avatar';
import { fetchWithTimeout, withClientTimeout } from '../utils/fetchWithTimeout';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function AuthModal({ isOpen, onClose }: AuthModalProps) {
  const [view, setView] = useState<'login' | 'register' | 'forgot'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [showPass, setShowPass] = useState(false);
  const submittingRef = useRef(false);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current) return;
    submittingRef.current = true;
    setLoading(true);
    try {
      const sanitizedEmail = sanitizeEmail(email);
      const sanitizedPassword = trimWhitespace(password);

      let loginEmail = sanitizedEmail;
      const isPhone = /^\+?[\d\s-]{10,}$/.test(sanitizedEmail);

      if (isPhone) {
        const { valid, normalized } = normalizeIndianMobile(sanitizedEmail);
        const searchPhone = valid ? normalized : sanitizedEmail;

        const response = await fetchWithTimeout('/api/auth/lookup-phone', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone: searchPhone }),
          timeoutMs: 12000,
        });

        if (response.ok) {
          const data = await response.json();
          if (data.found && data.email) {
            if (data.isGoogleOnly) {
              throw new Error('This account was created with Google Sign-In. Please click "Continue with Google".');
            }
            loginEmail = sanitizeEmail(data.email);
          } else {
            throw new Error('No account found with this mobile number.');
          }
        } else {
          throw new Error('Unable to verify mobile number. Please try again.');
        }
      }

      await withClientTimeout(
        signInWithEmailAndPassword(auth, loginEmail, sanitizedPassword),
        15000,
        'Login timed out. Please try again.'
      );
      showToast('Login Successful');
      onClose();
    } catch (error: any) {
      showToast(mapAuthError(error), 'error');
    } finally {
      submittingRef.current = false;
      setLoading(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current) return;
    if (!email) return showToast('Please enter your email or mobile number', 'error');
    submittingRef.current = true;
    setLoading(true);
    try {
      const res = await withClientTimeout(
        initiatePasswordReset(email),
        15000,
        'Password reset timed out. Please try again.'
      );
      if (res.success) {
        showToast(res.message);
        setView('login');
      } else {
        showToast(res.message, 'error');
      }
    } catch (error: any) {
      showToast(mapAuthError(error), 'error');
    } finally {
      submittingRef.current = false;
      setLoading(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current) return;
    submittingRef.current = true;
    setLoading(true);
    try {
      const sanitizedEmail = sanitizeEmail(email);
      const sanitizedName = trimWhitespace(name);
      const sanitizedPassword = trimWhitespace(password);

      const { valid, normalized, error: phoneErr } = normalizeIndianMobile(phone);
      if (!valid) {
        throw new Error(phoneErr || 'Please enter a valid 10-digit Indian mobile number.');
      }

      const phoneCheck = await withClientTimeout(
        checkPhoneRegistered(normalized),
        10000,
        'Phone verification timed out. Please try again.'
      );
      if (phoneCheck.inUse) {
        throw new Error('This mobile number is already registered with another account.');
      }

      const { user: firebaseUser } = await withClientTimeout(
        createUserWithEmailAndPassword(auth, sanitizedEmail, sanitizedPassword),
        15000,
        'Registration timed out. Please try again.'
      );
      const role = sanitizedEmail === 'indiacybercafe.com@gmail.com' ? 'admin' : 'user';

      const userProfile: UserProfile = {
        uid: firebaseUser.uid,
        name: sanitizedName,
        email: sanitizedEmail,
        phone: normalized,
        role,
        avatar: DEFAULT_AVATAR,
        authProvider: 'password',
        phoneVerified: false,
        profileCompleted: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };

      const sanitizedProfile = sanitizeUserProfile(userProfile);
      await withClientTimeout(
        set(ref(rtdb, `users/${firebaseUser.uid}`), sanitizedProfile),
        12000,
        'Saving profile timed out. Please refresh and check your account.'
      );

      firebaseUser.getIdToken().then(idToken => {
        fetchWithTimeout('/api/auth/sync-phone', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`
          },
          body: JSON.stringify({
            uid: firebaseUser.uid,
            phone: normalized,
            email: sanitizedEmail,
            isGoogleOnly: false
          }),
          timeoutMs: 10000,
        }).catch(err => console.warn('Phone index sync notice:', err));
      }).catch(() => {});

      sendRegistrationNotificationsOnce(sanitizedProfile).catch(() => {});

      showToast(`Account Created Successfully as ${role}!`);
      onClose();
    } catch (error: any) {
      showToast(mapAuthError(error), 'error');
    } finally {
      submittingRef.current = false;
      setLoading(false);
    }
  };

  const handleGoogleAuth = async () => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setGoogleLoading(true);
    try {
      const res = await signInWithGoogle({ avoidRedirect: true });
      if (res.success && res.user) {
        showToast(res.isNew ? 'Account created with Google. Welcome' : 'Login Successful');
        onClose();
      } else if (res.error) {
        showToast(res.error, 'error');
      }
    } catch (err: any) {
      showToast(mapAuthError(err), 'error');
    } finally {
      submittingRef.current = false;
      setGoogleLoading(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 app-safe-inset bg-black/70 z-[2000] flex items-center justify-center p-4">
      <motion.div
        initial={{ scale: 0.9, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        className="bg-white rounded-3xl w-full max-w-[420px] relative overflow-hidden shadow-lg"
      >
        <button
          onClick={onClose}
          className="absolute top-4 right-4 text-slate-400 hover:text-red-500 transition hover:rotate-90"
          aria-label="Close modal"
        >
          <IconRenderer name="x" className="w-6 h-6" />
        </button>

        <div className="p-6 sm:p-10">
          <div className="text-center mb-6 sm:mb-8">
            <h2 className="text-2xl sm:text-3xl font-bold text-navy">
              {view === 'login' ? 'Login' : view === 'register' ? 'Register' : 'Reset Password'}
            </h2>
            <p className="text-sm sm:text-base text-slate-500 mt-2">
              {view === 'login'
                ? 'Welcome Back to India Cyber Cafe'
                : view === 'register'
                  ? 'Create your account'
                  : 'Enter your email or mobile to recover account'}
            </p>
          </div>

          <form
            onSubmit={view === 'login' ? handleLogin : view === 'register' ? handleRegister : handleResetPassword}
            className="space-y-4 sm:space-y-5"
          >
            {view === 'register' && (
              <label className="block">
                <span className="mb-1.5 block text-sm font-medium text-ink-strong">Full name</span>
                <div className="relative">
                  <IconRenderer name="user" className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400 pointer-events-none" />
                  <input
                    type="text"
                    placeholder="Full Name"
                    required
                    className="input-field pl-11"
                    value={name}
                    onChange={e => setName(e.target.value)}
                    disabled={loading || googleLoading}
                  />
                </div>
              </label>
            )}

            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-ink-strong">{view === 'register' ? 'Email address' : 'Email or mobile'}</span>
              <div className="relative">
                <IconRenderer name="envelope" className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400 pointer-events-none" />
                <input
                  type={view === 'register' ? 'email' : 'text'}
                  placeholder={view === 'register' ? 'Email Address' : 'Email or Mobile'}
                  required
                  className="input-field pl-11"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  disabled={loading || googleLoading}
                />
              </div>
            </label>

            {view === 'register' && (
              <label className="block">
                <span className="mb-1.5 block text-sm font-medium text-ink-strong">Mobile number</span>
                <div className="relative">
                  <IconRenderer name="phone" className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400 pointer-events-none" />
                  <input
                    type="tel"
                    placeholder="Mobile Number"
                    required
                    className="input-field pl-11"
                    value={phone}
                    onChange={e => setPhone(e.target.value)}
                    disabled={loading || googleLoading}
                  />
                </div>
              </label>
            )}

            {view !== 'forgot' && (
              <label className="block">
                <span className="mb-1.5 block text-sm font-medium text-ink-strong">Password</span>
                <div className="relative">
                  <IconRenderer name="lock" className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400 pointer-events-none" />
                  <input
                    type={showPass ? 'text' : 'password'}
                    placeholder="Password"
                    required
                    className="input-field pl-11 pr-11"
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    disabled={loading || googleLoading}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass(!showPass)}
                    className="absolute right-1 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center rounded-lg text-slate-500 hover:text-navy transition-colors"
                    aria-label={showPass ? 'Hide password' : 'Show password'}
                  >
                    <IconRenderer name={showPass ? 'eye' : 'eye-slash'} className="w-5 h-5" />
                  </button>
                </div>
              </label>
            )}

            {view === 'login' && (
              <div className="text-right">
                <button
                  type="button"
                  onClick={() => setView('forgot')}
                  className="text-xs font-bold text-slate-400 hover:text-primary transition"
                >
                  Forgot Password?
                </button>
              </div>
            )}

            <button
              type="submit"
              disabled={loading || googleLoading}
              className="w-full bg-navy text-white py-3.5 sm:py-4 rounded-xl font-bold shadow-lg transition hover:shadow-md disabled:opacity-50 text-sm sm:text-base"
            >
              {loading
                ? 'Processing...'
                : view === 'login'
                  ? 'Login'
                  : view === 'register'
                    ? 'Register'
                    : 'Send Password Reset Link'}
            </button>

            {view !== 'forgot' && (
              <GoogleSignInButton
                onClick={handleGoogleAuth}
                loading={googleLoading}
                disabled={loading}
                className="mt-3 sm:mt-4"
                text="Continue with Google"
              />
            )}
          </form>

          <div className="mt-6 sm:mt-8 text-center p-4 sm:p-5 bg-primary/5 rounded-2xl border border-primary/10">
            <p className="text-slate-500 text-xs sm:text-sm mb-2">
              {view === 'login'
                ? 'New to India Cyber Cafe?'
                : view === 'register'
                  ? 'Already have an account?'
                  : 'Remember your password?'}
            </p>
            <button
              onClick={() => setView(view === 'login' ? 'register' : 'login')}
              className="text-navy text-sm sm:text-base font-bold hover:text-primary-dark transition bg-primary/10 px-4 py-2 rounded-lg border border-primary/20 hover:shadow-md"
            >
              {view === 'login' ? 'Create Account' : 'Sign In Here'}
            </button>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
