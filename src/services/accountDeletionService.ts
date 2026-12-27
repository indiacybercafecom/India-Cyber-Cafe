import {
  EmailAuthProvider,
  GoogleAuthProvider,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  User,
} from 'firebase/auth';
import { AccountDeletionRequestView, AccountDeletionType } from '../types';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import { getFriendlyErrorMessage } from '../utils/errorHandler';
import { mapAuthError } from './authService';

export const DELETION_CONFIRMATION_PHRASE = 'DELETE';

export type ReauthMethod = 'password' | 'google' | 'unsupported';

/** Picks how the signed-in user can prove identity again. Password wins when both are linked. */
export function getReauthMethod(user: User | null): ReauthMethod {
  const providers = (user?.providerData || []).map((p) => p?.providerId);
  if (providers.includes('password')) return 'password';
  if (providers.includes('google.com')) return 'google';
  return 'unsupported';
}

/** Re-authenticates the current Firebase user and returns a fresh ID token (auth_time = now). */
export async function reauthenticateForDeletion(user: User, password?: string): Promise<string> {
  const method = getReauthMethod(user);
  try {
    if (method === 'password') {
      if (!user.email) throw new Error('Your account has no email address for password confirmation.');
      if (!password) throw new Error('Enter your current password.');
      await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password));
    } else if (method === 'google') {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account', ...(user.email ? { login_hint: user.email } : {}) });
      const result = await reauthenticateWithPopup(user, provider);
      if (result.user.uid !== user.uid) throw new Error('Please choose the same Google account you are signed in with.');
    } else {
      throw new Error('Please sign out, sign in again, and return to this page within 5 minutes.');
    }
  } catch (err: any) {
    if (err?.code === 'auth/user-mismatch') {
      throw new Error('Please choose the same Google account you are signed in with.');
    }
    if (err?.code === 'auth/popup-blocked' || err?.code === 'auth/operation-not-supported-in-this-environment') {
      throw new Error('The Google window could not open here. Sign out, sign in again, then return to this page within 5 minutes.');
    }
    if (typeof err?.code === 'string' && err.code.startsWith('auth/')) throw new Error(mapAuthError(err));
    throw err;
  }
  return user.getIdToken(true);
}

async function parse(response: Response) {
  try {
    return await response.json();
  } catch {
    return {};
  }
}

export async function fetchDeletionStatus(idToken: string): Promise<{ success: boolean; request: AccountDeletionRequestView | null; error?: string }> {
  try {
    const response = await fetchWithTimeout('/api/account/deletion-request', {
      headers: { Authorization: `Bearer ${idToken}` },
      timeoutMs: 12000,
    });
    const result = await parse(response);
    if (!response.ok || !result.success) {
      return { success: false, request: null, error: getFriendlyErrorMessage(result.error, 'Could not load deletion status.') };
    }
    return { success: true, request: result.request || null };
  } catch (err: any) {
    return { success: false, request: null, error: getFriendlyErrorMessage(err, 'Please check your internet connection.') };
  }
}

export async function submitDeletionRequest(
  idToken: string,
  deletionType: AccountDeletionType,
  confirmation: string
): Promise<{ success: boolean; ticketId?: string; request?: AccountDeletionRequestView; code?: string; error?: string }> {
  try {
    const response = await fetchWithTimeout('/api/account/deletion-request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
      body: JSON.stringify({ deletionType, confirmation }),
      timeoutMs: 30000,
    });
    const result = await parse(response);
    if (!response.ok || !result.success) {
      return { success: false, code: result.code, ticketId: result.ticketId, error: getFriendlyErrorMessage(result.error, 'Could not submit the deletion request.') };
    }
    return { success: true, ticketId: result.ticketId, request: result.request };
  } catch (err: any) {
    return { success: false, error: getFriendlyErrorMessage(err, 'Please check your internet connection.') };
  }
}

export async function retryDeletionRequest(idToken: string): Promise<{ success: boolean; code?: string; error?: string }> {
  try {
    const response = await fetchWithTimeout('/api/account/deletion-request/retry', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
      body: '{}',
      timeoutMs: 15000,
    });
    const result = await parse(response);
    if (!response.ok || !result.success) {
      return { success: false, code: result.code, error: getFriendlyErrorMessage(result.error, 'Could not retry the request.') };
    }
    return { success: true };
  } catch (err: any) {
    return { success: false, error: getFriendlyErrorMessage(err, 'Please check your internet connection.') };
  }
}

/** Admin: run or retry processing of a self-service deletion request. */
export async function adminProcessDeletionRequest(
  idToken: string,
  id: string,
  force = false
): Promise<{ success: boolean; request?: any; error?: string }> {
  try {
    const response = await fetchWithTimeout(`/api/admin/privacy-requests/${encodeURIComponent(id)}/process-deletion`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
      body: JSON.stringify({ force }),
      timeoutMs: 115000,
    });
    const result = await parse(response);
    if (!response.ok || !result.success) {
      return { success: false, request: result.request, error: getFriendlyErrorMessage(result.error, 'Processing failed.') };
    }
    return { success: true, request: result.request };
  } catch (err: any) {
    return { success: false, error: getFriendlyErrorMessage(err, 'Processing failed.') };
  }
}
