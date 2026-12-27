import { useEffect, useState } from 'react';
import { auth, rtdb } from '../firebase';
import { onAuthStateChanged, User } from 'firebase/auth';
import { ref, onValue } from 'firebase/database';
import { UserProfile } from '../types';
import { checkRedirectAuth, ensureUserProfile, syncGoogleProfilePhoto } from '../services/authService';
import { shouldSyncGooglePhoto, resolveAvatarUrl, extractAuthPhotoUrl, getEmailAvatarUrl, DEFAULT_AVATAR } from '../utils/avatar';
import { linkGuestOrdersToAuthenticatedUser } from '../services/guestCheckoutService';
import { SUPER_ADMIN_EMAIL, SUPER_ADMIN_UID } from '../utils/permissions';

/**
 * Hook that separates auth identity from profile data
 * Returns:
 * - authUser: Firebase Auth identity (uid, email) - available immediately
 * - user: Full profile data - loads separately in background
 * - loading: authUser loading status (profile loading is separate)
 *
 * This prevents Home from being blocked while waiting for user profile
 */
export function useAuth() {
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState<Error | null>(null);

  useEffect(() => {
    // Check for any redirect authentication completion on initial mount (mobile browsers)
    checkRedirectAuth().catch(err => {
      console.warn('[useAuth] Redirect auth check notice:', err);
    });

    let userUnsubscribe: (() => void) | null = null;

    const authUnsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      // STEP 1: Set auth identity immediately (uid, email)
      setAuthUser(firebaseUser);
      setLoading(false);

      // Clean up previous profile listener if it exists
      if (userUnsubscribe) {
        userUnsubscribe();
        userUnsubscribe = null;
      }

      // STEP 2: Load the profile in the background
      if (firebaseUser) {
        linkGuestOrdersToAuthenticatedUser().catch(() => {});
        setProfileError(null);
        setProfileLoading(true);
        const userRef = ref(rtdb, `users/${firebaseUser.uid}`);

        // Set up real-time listener for profile updates
        userUnsubscribe = onValue(
           userRef,
           async (snapshot) => {
             if (snapshot.exists()) {
               const userData = snapshot.val() as UserProfile;

               // Automatically synchronize Google / email profile photo if missing, placeholder, or outdated
               const candidatePhoto = extractAuthPhotoUrl(firebaseUser) || getEmailAvatarUrl(firebaseUser.email || userData.email);
               if (candidatePhoto && !(userData.personalDataDeletedAt && !userData.customAvatar) && shouldSyncGooglePhoto(userData.avatar, candidatePhoto, userData.customAvatar)) {
                 syncGoogleProfilePhoto(firebaseUser.uid, candidatePhoto, userData.avatar, userData.customAvatar).catch(() => {});
               }

               // Ensure uid is always set from Firebase Auth and avatar is correctly resolved
               const userWithUid: UserProfile = {
                 ...userData,
                 uid: firebaseUser.uid,
                 avatar: resolveAvatarUrl(userData, firebaseUser),
                 phone: userData.phone || '',
                 profileCompleted: Boolean(userData.phone),
                 disabled: Boolean(userData.disabled === true),
               };

               // Security: Hardcoded check for Super Admin UID or email
               if (
                 userWithUid.uid === SUPER_ADMIN_UID ||
                 userWithUid.email?.toLowerCase() === SUPER_ADMIN_EMAIL
               ) {
                 userWithUid.role = 'admin';
                 userWithUid.disabled = false;
               }

               setUser(userWithUid);
               setProfileLoading(false);
             } else {
               // Profile does not exist yet (e.g., first-time Google sign-in)
               // Automatically create the initial user profile
               try {
                 const { profile } = await ensureUserProfile(firebaseUser, 'google');
                 setUser(profile);
               } catch (createErr: any) {
                 console.error('[useAuth] Auto profile creation notice:', createErr);
                 // Fallback for Admin email/UID if auto creation encounters issue
                 if (
                   firebaseUser.uid === SUPER_ADMIN_UID ||
                   firebaseUser.email?.toLowerCase() === SUPER_ADMIN_EMAIL
                 ) {
                   setUser({
                     uid: firebaseUser.uid,
                     email: firebaseUser.email || SUPER_ADMIN_EMAIL,
                     name: firebaseUser.displayName || 'Super Admin',
                     role: 'admin',
                     phone: '',
                     avatar:
                       firebaseUser.photoURL ||
                       DEFAULT_AVATAR,
                     authProvider: 'google',
                     createdAt: Date.now(),
                   });
                 } else {
                   setUser(null);
                 }
               }
               setProfileLoading(false);
             }
           },
          (error) => {
            console.error('Profile listener error:', error);
            setProfileError(error);
            setProfileLoading(false);
          }
        );
      } else {
        // Sign-out clears the application profile
        setUser(null);
        setProfileError(null);
        setProfileLoading(false);
      }
    });

    return () => {
      authUnsubscribe();
      if (userUnsubscribe) userUnsubscribe();
    };
  }, []);

  return { user, authUser, loading, profileLoading, profileError };
}
