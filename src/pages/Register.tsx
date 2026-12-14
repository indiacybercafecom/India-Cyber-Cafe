import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, Link, useLocation } from 'react-router-dom';
import { auth, rtdb } from '../firebase';
import { createUserWithEmailAndPassword } from 'firebase/auth';
import { ref, set } from 'firebase/database';
import { showToast } from '../components/Toast';
import { SEO } from '../components/SEO';
import { IconRenderer } from '../components/Icons';
import { GoogleSignInButton } from '../components/GoogleSignInButton';
import { motion } from 'motion/react';
import { UserProfile } from '../types';
import { sanitizeUserProfile, sanitizeEmail } from '../utils/sanitizer';
import { signInWithGoogle, normalizeIndianMobile, checkPhoneRegistered, mapAuthError, sendRegistrationNotificationsOnce } from '../services/authService';
import { DEFAULT_AVATAR } from '../utils/avatar';
import { fetchWithTimeout, withClientTimeout } from '../utils/fetchWithTimeout';
import { getSafeInternalRedirect } from '../utils/digitalDownload';

interface RegisterProps {
  user: UserProfile | null;
}

export function Register({ user }: RegisterProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [showPass, setShowPass] = useState(false);
  const submittingRef = useRef(false);
  const navigate = useNavigate();
  const location = useLocation();
  const searchParams = new URLSearchParams(location.search);
  const redirectPath = getSafeInternalRedirect(searchParams.get('redirect'), '/');

  useEffect(() => {
    if (user) {
      navigate(redirectPath, { replace: true });
    }
  }, [user, navigate, redirectPath]);

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current) return;
    submittingRef.current = true;
    setLoading(true);
    try {
      const sanitizedEmail = sanitizeEmail(email);
      const sanitizedName = name.trim();
      const sanitizedPassword = password.trim();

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
        throw new Error('This mobile number is already registered with another account. Please use a different number or sign in.');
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
        role: role,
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
      navigate(redirectPath);
    } catch (error: any) {
      showToast(mapAuthError(error), 'error');
    } finally {
      submittingRef.current = false;
      setLoading(false);
    }
  };

  const handleGoogleRegister = async () => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setGoogleLoading(true);
    try {
      const res = await signInWithGoogle();
      if (res.success) {
        if (res.user) {
          showToast(res.isNew ? 'Account created with Google. Welcome' : 'Welcome back');
          navigate(redirectPath, { replace: true });
        }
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

  return (
    <>
      <SEO noindex
        title="Register - Create Account | India Cyber Cafe"
        description="Create your free account at India Cyber Cafe to apply for government services, track applications, and access our store. Secure registration with email or Google."
        url="https://b.indiacybercafe.com/register"
        keywords="register, create account, sign up, user registration, digital services, google sign up"
        ogType="website"
      />
      <div className="min-h-[80vh] flex items-center justify-center p-4">
        <motion.div
          initial={{ y: 20, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          className="bg-white rounded-3xl w-full max-w-[440px] border border-line shadow-sm overflow-hidden"
        >
          <div className="p-6 sm:p-8">
            <div className="mb-8">
              <h1 className="text-[32px] leading-10 font-bold text-navy">Create account</h1>
              <p className="text-ink-muted mt-1">Create your India Cyber Cafe account</p>
            </div>

            <form onSubmit={handleRegister} className="space-y-4">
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

              <label className="block">
                <span className="mb-1.5 block text-sm font-medium text-ink-strong">Email address</span>
                <div className="relative">
                  <IconRenderer name="envelope" className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400 pointer-events-none" />
                  <input
                    type="email"
                    placeholder="Email Address"
                    required
                    className="input-field pl-11"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    disabled={loading || googleLoading}
                  />
                </div>
              </label>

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

              <button
                type="submit"
                disabled={loading || googleLoading}
                className="btn-primary w-full min-h-12"
              >
                {loading ? 'Creating account…' : 'Create account'}
              </button>

              <GoogleSignInButton
                onClick={handleGoogleRegister}
                loading={googleLoading}
                disabled={loading}
                className="mt-4"
                text="Continue with Google"
              />
            </form>

            <div className="mt-6 pt-6 border-t border-line flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-sm">
              <p className="text-ink-muted">Already have an account?</p>
              <Link
                to={`/login?redirect=${encodeURIComponent(redirectPath)}`}
                className="font-semibold text-navy hover:underline underline-offset-4"
              >
                Log in
              </Link>
            </div>
          </div>
        </motion.div>
      </div>
    </>
  );
}
