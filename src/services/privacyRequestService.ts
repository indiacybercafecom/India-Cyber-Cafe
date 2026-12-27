import { PrivacyRequest, PrivacyRequestCategory, PrivacyRequestStatus } from '../types';
import { getFriendlyErrorMessage } from '../utils/errorHandler';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import { auth } from '../firebase';

export const PRIVACY_REQUEST_CATEGORIES: { value: PrivacyRequestCategory; label: string; description: string }[] = [
  {
    value: 'privacy_question',
    label: 'Privacy Question / Inquiry',
    description: 'Ask questions about our data collection practices, storage, or third-party processors.',
  },
  {
    value: 'data_access',
    label: 'Data Access / Summary Request',
    description: 'Request a summary of your personal information held by India Cyber Cafe under the DPDP Act / IT Act.',
  },
  {
    value: 'data_correction',
    label: 'Data Correction / Update',
    description: 'Request correction or updating of inaccurate or outdated profile and contact records.',
  },
  {
    value: 'data_deletion',
    label: 'Data Erasure / Deletion',
    description: 'Request deletion of non-essential records (subject to statutory financial/tax retention requirements).',
  },
  {
    value: 'consent_withdrawal',
    label: 'Consent Withdrawal',
    description: 'Withdraw previously given consent for marketing or optional data processing.',
  },
  {
    value: 'consumer_grievance',
    label: 'Consumer E-Commerce Grievance',
    description: 'Escalate a service or order grievance to our designated Grievance Redressal Officer.',
  },
  {
    value: 'personal_data_deletion',
    label: 'Self-Service: Delete Personal Data',
    description: 'Verified in-account request to erase personal data while keeping the login. Use the Data & Account Deletion page.',
  },
  {
    value: 'account_deletion',
    label: 'Self-Service: Delete Account Permanently',
    description: 'Verified in-account request to delete the account and all eligible personal data. Use the Data & Account Deletion page.',
  },
  {
    value: 'other',
    label: 'Other Legal / Privacy Matter',
    description: 'Other privacy, data protection, or compliance inquiries.',
  },
];

export async function submitPrivacyRequest(
  data: {
    category: PrivacyRequestCategory;
    name: string;
    email: string;
    phone?: string;
    referenceId?: string;
    description: string;
    idempotencyKey?: string;
  },
  opts?: { signal?: AbortSignal; timeoutMs?: number }
): Promise<{ success: boolean; ticketId?: string; message?: string; error?: string }> {
  try {
    const response = await fetchWithTimeout('/api/privacy-requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
      timeoutMs: opts?.timeoutMs ?? 15000,
      signal: opts?.signal,
    });

    const result = await response.json();
    if (!response.ok || !result.success) {
      return { success: false, error: getFriendlyErrorMessage(result.error, 'Failed to submit privacy request') };
    }

    return {
      success: true,
      ticketId: result.ticketId,
      message: result.message,
    };
  } catch (error: any) {
    if (error?.name === 'AbortError') throw error;
    return { success: false, error: getFriendlyErrorMessage(error, 'Please check your internet connection.') };
  }
}

export async function trackPrivacyRequest(
  ticketId: string,
  email: string
): Promise<{ success: boolean; request?: PrivacyRequest; error?: string }> {
  try {
    const response = await fetchWithTimeout('/api/privacy-requests/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticketId, email }),
      timeoutMs: 12000,
    });

    const result = await response.json();
    if (!response.ok || !result.success) {
      return { success: false, error: getFriendlyErrorMessage(result.error, 'Request not found') };
    }

    return { success: true, request: result.request };
  } catch (error: any) {
    return { success: false, error: getFriendlyErrorMessage(error, 'Please check your internet connection.') };
  }
}

export async function fetchAdminPrivacyRequests(): Promise<PrivacyRequest[]> {
  try {
    const idToken = await auth.currentUser?.getIdToken();
    const response = await fetchWithTimeout('/api/admin/privacy-requests', {
      headers: idToken ? { Authorization: `Bearer ${idToken}` } : undefined,
      timeoutMs: 12000,
    });
    if (!response.ok) return [];
    const result = await response.json();
    return result.requests || [];
  } catch {
    return [];
  }
}

export async function updatePrivacyRequestStatus(
  id: string,
  status: PrivacyRequestStatus,
  adminNotes?: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const idToken = await auth.currentUser?.getIdToken();
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (idToken) headers.Authorization = `Bearer ${idToken}`;
    const response = await fetchWithTimeout(`/api/admin/privacy-requests/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ status, adminNotes }),
      timeoutMs: 12000,
    });
    const result = await response.json();
    return { success: Boolean(result.success), error: result.error ? getFriendlyErrorMessage(result.error, 'Failed to update request') : undefined };
  } catch (err: any) {
    return { success: false, error: getFriendlyErrorMessage(err, 'Failed to update request') };
  }
}
