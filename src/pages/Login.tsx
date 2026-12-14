import React, { useState, useEffect } from 'react';
import { useNavigate, Link, useLocation } from 'react-router-dom';
import { auth, rtdb } from '../firebase';
import { signInWithEmailAndPassword, User as FirebaseUser } from 'firebase/auth';
import { ref, get, query, orderByChild, equalTo } from 'firebase/database';
import { showToast } from '../components/Toast';
import { SEO } from '../components/SEO';
import { IconRenderer } from '../components/Icons';
import { GoogleSignInButton } from '../components/GoogleSignInButton';
import { motion } from 'motion/react';
import { UserProfile } from '../types';
import { sanitizeEmail, trimWhitespace } from '../utils/sanitizer';
import { signInWithGoogle, normalizeIndianMobile, mapAuthError } from '../services/authService';
import { getSafeInternalRedirect } from '../utils/digitalDownload';

interface LoginProps {
  user: UserProfile | null;
  authUser: FirebaseUser | null;
  authLoading: boolean;
}

export function Login({ authUser, authLoading }: LoginProps) {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [showPass, setShowPass] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const searchParams = new URLSearchParams(location.search);
  const redirectPath = getSafeInternalRedirect(searchParams.get('redirect'), '/');

  useEffect(() => {
    if (!authLoading && authUser) {
      navigate(redirectPath, { replace: true });
    }
  }, [authUser, authLoading, navigate, redirectPath]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const sanitizedIdentifier = trimWhitespace(identifier);
      const sanitizedPassword = trimWhitespace(password);

      let loginEmail = sanitizedIdentifier;
      const isPhone = /^\+?[\d\s-]{10,}$/.test(sanitizedIdentifier);

      if (isPhone) {
        const { valid, normalized } = normalizeIndianMobile(sanitizedIdentifier);
        const searchPhone = valid ? normalized : sanitizedIdentifier;

        const response = await fetch('/api/auth/lookup-phone', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone: searchPhone }),
        });

        if (response.ok) {
          const data = await response.json();
          if (data.found && data.email) {
            if (data.isGoogleOnly) {
              throw new Error('This account was created with Google Sign-In. Please click "Continue with Google" below.');
            }
            loginEmail = sanitizeEmail(data.email);
          } else {
            throw new Error('No account found with this phone number.');
          }
        } else {
          throw new Error('Unable to verify phone number. Please try again.');
        }
      } else {
        loginEmail = sanitizeEmail(sanitizedIdentifier);
      }

      await signInWithEmailAndPassword(auth, loginEmail, sanitizedPassword);
      showToast('Login Successful');
    } catch (error: any) {
      console.error('Login Error:', error.code, error.message);
      showToast(mapAuthError(error), 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setGoogleLoading(true);
    try {
      const res = await signInWithGoogle();
      if (res.success) {
        if (res.user) {
          showToast(res.isNew ? 'Account created with Google. Welcome' : 'Login Successful');
          navigate(redirectPath, { replace: true });
        }
      } else if (res.error) {
        showToast(res.error, 'error');
      }
    } catch (err: any) {
      showToast(mapAuthError(err), 'error');
    } finally {
      setGoogleLoading(false);
    }
  };

  return (
    <>
      <SEO noindex
        title="Login - Sign In to Your Account | India Cyber Cafe"
        description="Login to your India Cyber Cafe account to track applications, manage orders, and access digital services. Secure login with email, mobile, or Google."
        url="https://b.indiacybercafe.com/login"
        keywords="login, sign in, user login, account access, digital services, google sign in"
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
              <h1 className="text-[32px] leading-10 font-bold text-navy">Log in</h1>
              <p className="text-ink-muted mt-1">Sign in to your India Cyber Cafe account</p>
            </div>

            <form onSubmit={handleLogin} className="space-y-4">
              <label className="block">
                <span className="mb-1.5 block text-sm font-medium text-ink-strong">Email or mobile</span>
                <div className="relative">
                  <IconRenderer name="envelope" className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400 pointer-events-none" />
                  <input
                    type="text"
                    placeholder="Email or Mobile"
                    required
                    className="input-field pl-11"
                    value={identifier}
                    onChange={e => setIdentifier(e.target.value)}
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

              <div className="text-right">
                <Link
                  to="/forgot-password"
                  title="Forgot Password"
                  className="text-sm font-medium text-navy hover:underline underline-offset-4"
                >
                  Forgot password?
                </Link>
              </div>

              <button
                type="submit"
                disabled={loading || googleLoading}
                className="btn-primary w-full min-h-12"
              >
                {loading ? 'Logging in…' : 'Log in'}
              </button>

              <GoogleSignInButton
                onClick={handleGoogleSignIn}
                loading={googleLoading}
                disabled={loading}
                className="mt-4"
                text="Continue with Google"
              />
            </form>

            <div className="mt-6 pt-6 border-t border-line flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-sm">
              <p className="text-ink-muted">New to India Cyber Cafe?</p>
              <Link
                to={`/register?redirect=${encodeURIComponent(redirectPath)}`}
                className="font-semibold text-navy hover:underline underline-offset-4"
              >
                Create account
              </Link>
            </div>
          </div>
        </motion.div>
      </div>
    </>
  );
}
