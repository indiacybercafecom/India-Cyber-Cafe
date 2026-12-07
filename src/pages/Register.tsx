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
          showToast(res.isNew ? 'Account created with Google! Welcome!' : 'Welcome back!');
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
          className="bg-white rounded-3xl w-full max-w-[420px] shadow-2xl border-t-8 border-primary overflow-hidden"
        >
          <div className="p-8 sm:p-10">
            <div className="text-center mb-10">
              <h2 className="text-3xl font-bold text-navy">Register</h2>
              <p className="text-slate-400 mt-2">Create your India Cyber Cafe account</p>
            </div>

            <form onSubmit={handleRegister} className="space-y-5">
              <div className="relative border-b-2 border-slate-100 focus-within:border-primary transition-all">
                <IconRenderer name="user" className="absolute left-2 top-3 text-slate-400" />
                <input
                  type="text"
                  placeholder="Full Name"
                  required
                  className="w-full pl-10 pr-4 py-3 outline-none bg-transparent text-sm sm:text-base"
                  value={name}
                  onChange={e => setName(e.target.value)}
                  disabled={loading || googleLoading}
                />
              </div>

              <div className="relative border-b-2 border-slate-100 focus-within:border-primary transition-all">
                <IconRenderer name="envelope" className="absolute left-2 top-3 text-slate-400" />
                <input
                  type="email"
                  placeholder="Email Address"
                  required
                  className="w-full pl-10 pr-4 py-3 outline-none bg-transparent text-sm sm:text-base"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  disabled={loading || googleLoading}
                />
              </div>

              <div className="relative border-b-2 border-slate-100 focus-within:border-primary transition-all">
                <IconRenderer name="phone" className="absolute left-2 top-3 text-slate-400" />
                <input
                  type="tel"
                  placeholder="Mobile Number"
                  required
                  className="w-full pl-10 pr-4 py-3 outline-none bg-transparent text-sm sm:text-base"
                  value={phone}
                  onChange={e => setPhone(e.target.value)}
                  disabled={loading || googleLoading}
                />
              </div>

              <div className="relative border-b-2 border-slate-100 focus-within:border-primary transition-all">
                <IconRenderer name="lock" className="absolute left-2 top-3 text-slate-400" />
                <input
                  type={showPass ? 'text' : 'password'}
                  placeholder="Password"
                  required
                  className="w-full pl-10 pr-10 py-3 outline-none bg-transparent text-sm sm:text-base"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  disabled={loading || googleLoading}
                />
                <button
                  type="button"
                  onClick={() => setShowPass(!showPass)}
                  className="absolute right-2 top-3 text-slate-400 hover:text-primary transition-all"
                  aria-label={showPass ? 'Hide password' : 'Show password'}
                >
                  <IconRenderer name={showPass ? 'eye' : 'eye-slash'} className="w-5 h-5" />
                </button>
              </div>

              <button
                type="submit"
                disabled={loading || googleLoading}
                className="w-full bg-linear-to-br from-navy to-navy-light text-white py-4 rounded-xl font-bold shadow-lg shadow-navy/25 transition-all hover:-translate-y-1 disabled:opacity-50 text-sm sm:text-base"
              >
                {loading ? 'Creating Account...' : 'Register'}
              </button>

              <GoogleSignInButton
                onClick={handleGoogleRegister}
                loading={googleLoading}
                disabled={loading}
                className="mt-4"
                text="Continue with Google"
              />
            </form>

            <div className="mt-8 text-center p-5 bg-linear-to-br from-primary/5 to-navy/5 rounded-2xl border border-primary/10">
              <p className="text-slate-500 text-sm mb-2">Already have an account?</p>
              <Link
                to={`/login?redirect=${encodeURIComponent(redirectPath)}`}
                className="text-primary font-bold hover:text-primary-dark transition-all inline-block bg-primary/10 px-6 py-2 rounded-lg border border-primary/20"
              >
                Sign In Here
              </Link>
            </div>
          </div>
        </motion.div>
      </div>
    </>
  );
}
