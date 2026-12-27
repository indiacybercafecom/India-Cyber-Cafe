import {
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  sendPasswordResetEmail,
  verifyPasswordResetCode,
  confirmPasswordReset,
  User as FirebaseUser,
  ActionCodeSettings,
} from 'firebase/auth';
import { ref, get, set, update, runTransaction } from 'firebase/database';
import { auth, rtdb } from '../firebase';
import { UserProfile } from '../types';
import { sanitizeUserProfile, sanitizeEmail, trimWhitespace } from '../utils/sanitizer';
import { notifyRegistrationApi } from './emailService';
import { getFriendlyErrorMessage } from '../utils/errorHandler';
import { shouldSyncGooglePhoto, extractAuthPhotoUrl, getEmailAvatarUrl, DEFAULT_AVATAR } from '../utils/avatar';

// Reusable Google Auth Provider instance
export const googleAuthProvider = new GoogleAuthProvider();
googleAuthProvider.addScope('profile');
googleAuthProvider.addScope('email');
googleAuthProvider.setCustomParameters({
  prompt: 'select_account',
});

/**
 * Normalizes and validates a 10-digit Indian mobile number.
 * Accepts numbers with optional '+91', '0', or '91' prefix.
 */
export function normalizeIndianMobile(rawPhone: string): { valid: boolean; normalized: string; error?: string } {
  if (!rawPhone || typeof rawPhone !== 'string') {
    return { valid: false, normalized: '', error: 'Mobile number is required' };
  }

  // Remove spaces, hyphens, parentheses
  let cleaned = rawPhone.trim().replace(/[\s\-\(\)]/g, '');

  // Strip international prefix '+91' or '91' if followed by 10 digits
  if (cleaned.startsWith('+91')) {
    cleaned = cleaned.slice(3);
  } else if (cleaned.startsWith('0') && cleaned.length === 11) {
    cleaned = cleaned.slice(1);
  } else if (cleaned.startsWith('91') && cleaned.length === 12) {
    cleaned = cleaned.slice(2);
  }

  // Validate: must be exactly 10 digits and start with 6, 7, 8, or 9
  if (!/^[6-9]\d{9}$/.test(cleaned)) {
    return {
      valid: false,
      normalized: cleaned,
      error: 'Please enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9.',
    };
  }

  return { valid: true, normalized: cleaned };
}

/**
 * Checks if a phone number is already registered to another user profile.
 */
export async function checkPhoneRegistered(
  phoneNumber: string,
  excludeUid?: string
): Promise<{ inUse: boolean; existingUid?: string; existingEmail?: string; isGoogleOnly?: boolean }> {
  try {
    const { valid, normalized } = normalizeIndianMobile(phoneNumber);
    if (!valid) return { inUse: false };

    const response = await fetch('/api/auth/check-phone', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: normalized, excludeUid }),
    });

    if (response.ok) {
      const data = await response.json();
      return {
        inUse: Boolean(data.inUse),
        isGoogleOnly: Boolean(data.isGoogleOnly),
      };
    }

    return { inUse: false };
  } catch (err) {
    console.warn('[authService] Error checking phone uniqueness:', err);
    return { inUse: false };
  }
}

// In-memory set to prevent duplicate database writes for the same photo in a single session
const syncedUidsInSession = new Set<string>();

/**
 * Synchronizes the user's latest Google profile photo to Realtime Database.
 * Runs safely in the background, only updates when necessary, and preserves custom uploads.
 */
export async function syncGoogleProfilePhoto(
  uid: string,
  googlePhotoURL: string,
  existingAvatar?: string | null,
  customAvatar?: boolean
): Promise<boolean> {
  if (!uid || !googlePhotoURL) return false;

  const sessionKey = `${uid}:${googlePhotoURL}`;
  if (syncedUidsInSession.has(sessionKey)) return false;

  if (!shouldSyncGooglePhoto(existingAvatar, googlePhotoURL, customAvatar)) {
    return false;
  }

  try {
    syncedUidsInSession.add(sessionKey);
    const userRef = ref(rtdb, `users/${uid}`);
    await update(userRef, {
      avatar: googlePhotoURL,
      updatedAt: Date.now(),
    });
    return true;
  } catch (err) {
    console.warn('[authService] Could not sync Google profile photo to database:', err);
    syncedUidsInSession.delete(sessionKey);
    return false;
  }
}

// In-flight memoization to prevent concurrent race conditions in the same browser tab / JS process
const inFlightEnsureProfile = new Map<string, Promise<{ profile: UserProfile; isNew: boolean }>>();
const inFlightNotification = new Map<string, Promise<boolean>>();

/**
 * Sends welcome email to the user and new user notification to all admins exactly once.
 * Uses atomic Realtime Database transactions (`runTransaction`) and process memoization
 * to guarantee idempotency across concurrent callers, React StrictMode, or auth listeners.
 */
export function sendRegistrationNotificationsOnce(
  profile: Pick<UserProfile, 'uid' | 'name' | 'email' | 'phone'>,
  options?: { isGoogle?: boolean }
): Promise<boolean> {
  const uid = profile?.uid;
  const userEmail = (profile?.email || '').toLowerCase().trim();
  if (!uid || !userEmail) return Promise.resolve(false);

  // In-process memoization: if a notification task is already active for this UID, reuse it
  if (inFlightNotification.has(uid)) {
    return inFlightNotification.get(uid)!;
  }

  const notificationPromise = (async (): Promise<boolean> => {
    try {
      const notifiedRef = ref(rtdb, `users/${uid}/registrationNotified`);

      // Run an atomic RTDB transaction to claim the notification task
      let wasClaimed = false;
      const txResult = await runTransaction(notifiedRef, (currentVal) => {
        // If already set to any value (status 'claimed' or 'sent' or true), abort claim
        if (currentVal !== null && currentVal !== undefined) {
          return; // Abort transaction
        }
        wasClaimed = true;
        return {
          status: 'claimed',
          claimedAt: Date.now(),
        };
      });

      // If aborted or not claimed, another execution won the race
      if (!txResult.committed || !wasClaimed) {
        console.log(`[authService] Registration notification already processed for ${uid}. Skipping.`);
        return false;
      }

      // Dispatch role-separated customer welcome + admin alert via server endpoint
      await notifyRegistrationApi({ isGoogle: Boolean(options?.isGoogle) }).catch((err) => {
        console.warn('[authService] Failed sending registration notification:', err);
      });

      // Mark status as 'sent' in database
      await update(notifiedRef, {
        status: 'sent',
        sentAt: Date.now(),
      }).catch(() => {});

      return true;
    } catch (err) {
      console.error('[authService] Error in sendRegistrationNotificationsOnce:', err);
      return false;
    } finally {
      // Clear in-flight promise after a brief window
      const timer = setTimeout(() => inFlightNotification.delete(uid), 15000);
      if ((timer as any)?.unref) (timer as any).unref();
    }
  })();

  inFlightNotification.set(uid, notificationPromise);
  return notificationPromise;
}

/**
 * Ensures or creates a user profile in RTDB for an authenticated Firebase user.
 * Preserves all existing data, roles, and records if the profile already exists.
 * Deduplicates concurrent calls in flight and ensures only 1 registration notification is sent.
 */
export async function ensureUserProfile(
  firebaseUser: FirebaseUser,
  provider: 'google' | 'password' = 'google'
): Promise<{ profile: UserProfile; isNew: boolean }> {
  const uid = firebaseUser?.uid;
  if (!uid) {
    throw new Error('User UID is missing.');
  }

  // Deduplicate concurrent calls in flight for the same user
  const inFlight = inFlightEnsureProfile.get(uid);
  if (inFlight) {
    return inFlight;
  }

  const task = (async (): Promise<{ profile: UserProfile; isNew: boolean }> => {
    try {
      const userRef = ref(rtdb, `users/${uid}`);
      const snapshot = await get(userRef);

      if (snapshot.exists()) {
        const existing = snapshot.val() as UserProfile;
        // Update timestamp and authProvider if missing without touching role or personal data
        const safeUpdates: Partial<UserProfile> = {
          updatedAt: Date.now(),
        };
        if (!existing.authProvider) {
          safeUpdates.authProvider = provider;
        }
        // Automatically recover and update Google profile photo if missing, placeholder, or outdated
        const candidatePhoto = extractAuthPhotoUrl(firebaseUser) || getEmailAvatarUrl(firebaseUser.email);
        if (candidatePhoto && shouldSyncGooglePhoto(existing.avatar, candidatePhoto, existing.customAvatar)) {
          safeUpdates.avatar = candidatePhoto;
        }
        await update(userRef, safeUpdates);

        return {
          profile: { ...existing, ...safeUpdates },
          isNew: false,
        };
      }

      // Create new profile for Google or external registration
      const userEmail = (firebaseUser.email || '').toLowerCase().trim();
      const isSuperAdmin = userEmail === 'indiacybercafe.com@gmail.com';
      const role = isSuperAdmin ? 'admin' : 'user';
      const phone = firebaseUser.phoneNumber || '';
      const initialPhoto = extractAuthPhotoUrl(firebaseUser) || getEmailAvatarUrl(userEmail) || DEFAULT_AVATAR;

      const newProfile: UserProfile = {
        uid: firebaseUser.uid,
        name: firebaseUser.displayName?.trim() || userEmail.split('@')[0] || 'User',
        email: userEmail,
        phone,
        role,
        avatar: initialPhoto,
        authProvider: provider,
        phoneVerified: Boolean(phone),
        profileCompleted: Boolean(phone),
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };

      const sanitized = sanitizeUserProfile(newProfile);
      await set(userRef, sanitized);

      // Trigger centralized idempotent notification (dispatches exactly once)
      if (userEmail) {
        sendRegistrationNotificationsOnce(sanitized, { isGoogle: provider === 'google' }).catch(() => {});
      }

      return { profile: sanitized, isNew: true };
    } finally {
      // Clear in-flight promise after a brief window
      const timer = setTimeout(() => inFlightEnsureProfile.delete(uid), 3000);
      if ((timer as any)?.unref) (timer as any).unref();
    }
  })();

  inFlightEnsureProfile.set(uid, task);
  return task;
}

/**
 * Initiates Google Sign-In with popup, falling back to redirect on mobile / popup blocked.
 */
export async function signInWithGoogle(options?: { avoidRedirect?: boolean }): Promise<{ success: boolean; user?: FirebaseUser; isNew?: boolean; error?: string }> {
  const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(
    typeof navigator !== 'undefined' ? navigator.userAgent : ''
  );

  // Android app WebView: never run popup/redirect inside the WebView (it navigates the WebView
  // away to the Firebase auth handler, so the app's code handoff later lands on a page without
  // window.ICCAppAuth and times out). Hand Google sign-in to the native app (Chrome Custom Tab).
  if (typeof window !== 'undefined') {
    const native: any = (window as any).AndroidAuthBridge || (window as any).IccNativeApp;
    if (native && typeof native.openGoogleLogin === 'function') {
      try {
        console.info('[appAuthBridge] stage', 'native_google_login');
        native.openGoogleLogin(`${window.location.origin}/auth/google-start?app_mode=1`);
        return { success: true }; // the app completes sign-in via window.ICCAppAuth
      } catch { /* fall through to web flow */ }
    }
  }

  try {
    let result;
    if (isMobile) {
      try {
        result = await signInWithPopup(auth, googleAuthProvider);
      } catch (popupErr: any) {
        if (popupErr.code === 'auth/popup-blocked') {
          if (options?.avoidRedirect) {
            return {
              success: false,
              error: 'Google sign-in popup was blocked. Please allow popups or sign in with Email/Mobile & Password to keep your form details saved.',
            };
          }
          // Fallback to redirect authentication when not preserving in-memory file selections
          await signInWithRedirect(auth, googleAuthProvider);
          return { success: true }; // Page will redirect
        }
        throw popupErr;
      }
    } else {
      try {
        result = await signInWithPopup(auth, googleAuthProvider);
      } catch (popupErr: any) {
        if (popupErr.code === 'auth/popup-blocked' && options?.avoidRedirect) {
          return {
            success: false,
            error: 'Google sign-in popup was blocked. Please allow popups or sign in with Email/Mobile & Password to keep your form details saved.',
          };
        }
        throw popupErr;
      }
    }

    if (result && result.user) {
      const { isNew } = await ensureUserProfile(result.user, 'google');
      return { success: true, user: result.user, isNew };
    }

    return { success: false, error: 'Authentication did not complete.' };
  } catch (error: any) {
    console.error('[authService] Google Sign-in error:', error);
    return { success: false, error: mapAuthError(error) };
  }
}

/**
 * Checks for any pending redirect authentication results on page load.
 */
export async function checkRedirectAuth(): Promise<{ success: boolean; user?: FirebaseUser; isNew?: boolean; error?: string } | null> {
  try {
    const result = await getRedirectResult(auth);
    if (result && result.user) {
      const { isNew } = await ensureUserProfile(result.user, 'google');
      return { success: true, user: result.user, isNew };
    }
    return null;
  } catch (error: any) {
    console.error('[authService] Redirect auth resolution error:', error);
    return { success: false, error: mapAuthError(error) };
  }
}

/**
 * Password recovery supporting both Email and Mobile number.
 * - Email input: Initiates Firebase sendPasswordResetEmail().
 * - Mobile input: Finds associated email in RTDB (matching 10-digit, +91, or 91 format),
 *   then initiates Firebase sendPasswordResetEmail().
 * - Google-only accounts: Informs user that their account uses Google Sign-In.
 */
export async function initiatePasswordReset(identifier: string): Promise<{
  success: boolean;
  message: string;
  isGoogleAccount?: boolean;
}> {
  const cleaned = trimWhitespace(identifier);
  if (!cleaned) {
    return { success: false, message: 'Please enter your registered email address or mobile number.' };
  }

  const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned);
  let targetEmail = '';
  let isGoogleOnly = false;

  try {
    if (isEmail) {
      targetEmail = sanitizeEmail(cleaned);
      // Check via safe non-PII server endpoint whether account is Google-only
      try {
        const response = await fetch('/api/auth/lookup-email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: targetEmail }),
        });
        if (response.ok) {
          const lookup = await response.json();
          if (lookup.found && lookup.isGoogleOnly) {
            isGoogleOnly = true;
          }
        }
      } catch {
        // Proceed to standard password reset attempt if lookup endpoint is unavailable
      }
    } else {
      // Validate Indian mobile number
      const { valid, normalized, error: phoneErr } = normalizeIndianMobile(cleaned);
      if (!valid) {
        return { success: false, message: phoneErr || 'Please enter a valid mobile number or email address.' };
      }

      // Lookup email associated with this mobile via secure backend API
      const response = await fetch('/api/auth/lookup-phone', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: normalized }),
      });

      if (response.ok) {
        const lookup = await response.json();
        if (lookup.found && lookup.email) {
          targetEmail = sanitizeEmail(lookup.email);
          if (lookup.isGoogleOnly) {
            isGoogleOnly = true;
          }
        }
      }
    }

    if (isGoogleOnly) {
      return {
        success: false,
        isGoogleAccount: true,
        message: 'This account was created with Google Sign-In and does not use a password. Please sign in using "Continue with Google".',
      };
    }

    if (targetEmail) {
      const actionCodeSettings: ActionCodeSettings = {
        url: typeof window !== 'undefined' && window.location.origin
          ? `${window.location.origin}/reset-password`
          : 'https://b.indiacybercafe.com/reset-password',
        handleCodeInApp: true,
      };

      try {
        await sendPasswordResetEmail(auth, targetEmail, actionCodeSettings);
      } catch (actionErr: any) {
        // Fallback to standard email reset if deep linking URL is rejected
        console.warn('[authService] ActionCodeSettings fallback to standard email:', actionErr?.message);
        await sendPasswordResetEmail(auth, targetEmail);
      }
    }

    // Generic response to prevent account enumeration
    return {
      success: true,
      message: 'If an account matches the provided details, password recovery instructions will be sent to the registered email address.',
    };
  } catch (err: any) {
    console.error('[authService] Password reset error:', err);
    // If Firebase reports user not found, still return generic safe response
    if (err.code === 'auth/user-not-found') {
      return {
        success: true,
        message: 'If an account matches the provided details, password recovery instructions will be sent to the registered email address.',
      };
    }
    return { success: false, message: mapAuthError(err) };
  }
}

/**
 * Validates the one-time action code (oobCode) from the password reset email link.
 * Returns the associated email address if the code is valid.
 */
export async function verifyPasswordReset(oobCode: string): Promise<{ success: boolean; email?: string; error?: string }> {
  try {
    const email = await verifyPasswordResetCode(auth, oobCode);
    return { success: true, email };
  } catch (error: any) {
    console.error('[authService] verifyPasswordReset error:', error);
    return { success: false, error: mapAuthError(error) };
  }
}

/**
 * Completes the password reset by applying the new password.
 */
export async function confirmPasswordUpdate(oobCode: string, newPass: string): Promise<{ success: boolean; error?: string }> {
  try {
    await confirmPasswordReset(auth, oobCode, newPass);
    return { success: true };
  } catch (error: any) {
    console.error('[authService] confirmPasswordReset error:', error);
    return { success: false, error: mapAuthError(error) };
  }
}

/**
 * Maps Firebase Auth error codes to user-friendly messages.
 * Delegates to centralized getFriendlyErrorMessage.
 */
export function mapAuthError(error: any): string {
  return getFriendlyErrorMessage(error, 'Something went wrong. Please try again.');
}
