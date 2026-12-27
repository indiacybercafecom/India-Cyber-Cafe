import { auth } from '../firebase';
import type { Application, PaymentGateway, UserProfile } from '../types';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import {
  createApplicationPaymentApi,
  confirmApplicationPaymentApi,
  recoverApplicationPaymentApi,
} from './emailService';
import { getRazorpayKeyId, loadRazorpayScript } from './razorpayService';

export const PENDING_APP_PAYMENT_KEY = 'icc_pending_app_payment';

const activeAppPaymentIds = new Set<string>();

export interface ApplicationPaymentStatusResponse {
  success: boolean;
  appId: string;
  status: string;
  charge: number;
  paymentMethod: string;
  originalPaymentMethod: string;
  paymentStatus: 'pending' | 'completed' | 'failed' | 'refunded';
  payableOnline: boolean;
  payableReason?: string | null;
  razorpayOrderId?: string | null;
  razorpayPaymentId?: string | null;
  transactionRef?: string | null;
  paidAt?: string | null;
  refundedAt?: string | null;
  refundAmount?: number | null;
  lastPaymentError?: string | null;
  application?: Application;
  error?: string;
}

export interface ExistingAppOrderResponse {
  success: boolean;
  alreadyPaid?: boolean;
  verified?: boolean;
  reused?: boolean;
  appId: string;
  razorpayOrderId?: string;
  order_id?: string;
  amount?: number;
  amountInRupees?: number;
  currency?: string;
  keyId?: string;
  paymentStatus?: string;
  transactionRef?: string;
  paidAt?: string | null;
  application?: Application;
  error?: string;
  code?: string;
}

export interface VerifyExistingAppPaymentResponse {
  success: boolean;
  verified: boolean;
  duplicate?: boolean;
  appId: string;
  paymentStatus: 'completed';
  transactionRef?: string;
  paidAt?: string | null;
  application?: Application;
  error?: string;
  code?: string;
}

async function getBearerHeaders(): Promise<Record<string, string>> {
  const idToken = await auth.currentUser?.getIdToken().catch(() => null);
  if (!idToken) {
    throw new Error('Authentication required. Please sign in and try again.');
  }
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${idToken}`,
  };
}

export function savePendingPaymentSession(appId: string, kind: 'new' | 'existing') {
  try {
    window.localStorage.setItem(
      PENDING_APP_PAYMENT_KEY,
      JSON.stringify({ appId, kind, createdAt: Date.now() })
    );
  } catch {}
}

export function clearPendingPaymentSession(expectedAppId?: string) {
  try {
    if (!expectedAppId) {
      window.localStorage.removeItem(PENDING_APP_PAYMENT_KEY);
      return;
    }
    const raw = window.localStorage.getItem(PENDING_APP_PAYMENT_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed?.appId || parsed.appId === expectedAppId) {
      window.localStorage.removeItem(PENDING_APP_PAYMENT_KEY);
    }
  } catch {}
}

export async function getApplicationPaymentStatusApi(
  appId: string,
  opts?: { signal?: AbortSignal; timeoutMs?: number }
): Promise<ApplicationPaymentStatusResponse> {
  const headers = await getBearerHeaders();
  const resp = await fetchWithTimeout(
    `/api/applications/${encodeURIComponent(appId)}/payment-status`,
    {
      method: 'GET',
      headers,
      timeoutMs: opts?.timeoutMs ?? 15000,
      signal: opts?.signal,
    }
  );
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data?.success) {
    const err = new Error(data?.error || 'Could not check payment status.') as Error & {
      status?: number;
      code?: string;
    };
    err.status = resp.status;
    if (data?.code) err.code = String(data.code);
    throw err;
  }
  return data;
}

export async function createExistingApplicationPaymentOrderApi(
  appId: string,
  opts?: { signal?: AbortSignal; timeoutMs?: number }
): Promise<ExistingAppOrderResponse> {
  const headers = await getBearerHeaders();
  const resp = await fetchWithTimeout(
    `/api/applications/${encodeURIComponent(appId)}/create-payment-order`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
      timeoutMs: opts?.timeoutMs ?? 20000,
      signal: opts?.signal,
    }
  );
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data?.success) {
    const err = new Error(data?.error || 'Unable to start payment order.') as Error & {
      status?: number;
      code?: string;
    };
    err.status = resp.status;
    if (data?.code) err.code = String(data.code);
    throw err;
  }
  return data;
}

export async function verifyExistingApplicationPaymentApi(
  appId: string,
  payload: {
    razorpay_payment_id: string;
    razorpay_order_id: string;
    razorpay_signature: string;
  },
  opts?: { signal?: AbortSignal; timeoutMs?: number }
): Promise<VerifyExistingAppPaymentResponse> {
  const headers = await getBearerHeaders();
  const resp = await fetchWithTimeout(
    `/api/applications/${encodeURIComponent(appId)}/verify-payment`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      timeoutMs: opts?.timeoutMs ?? 20000,
      signal: opts?.signal,
    }
  );
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data?.success || !data?.verified) {
    const err = new Error(data?.error || 'Payment verification failed.') as Error & {
      status?: number;
      code?: string;
    };
    err.status = resp.status;
    if (data?.code) err.code = String(data.code);
    throw err;
  }
  return data;
}

export async function recoverPendingApplicationPaymentIfAny(): Promise<{
  recovered: boolean;
  appId?: string;
  kind?: 'new' | 'existing';
  application?: Application;
  transactionRef?: string;
}> {
  if (!auth.currentUser) return { recovered: false };
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(PENDING_APP_PAYMENT_KEY);
  } catch {}
  if (!raw) return { recovered: false };

  let parsed: { appId?: string; kind?: 'new' | 'existing'; createdAt?: number } | null = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    clearPendingPaymentSession();
    return { recovered: false };
  }

  if (!parsed?.appId || (parsed.createdAt && Date.now() - parsed.createdAt > 6 * 60 * 60 * 1000)) {
    clearPendingPaymentSession();
    return { recovered: false };
  }

  try {
    const rec = await recoverApplicationPaymentApi(parsed.appId);
    if (rec?.verified && rec?.application) {
      clearPendingPaymentSession(parsed.appId);
      return {
        recovered: true,
        appId: parsed.appId,
        kind: parsed.kind || 'new',
        application: rec.application as Application,
        transactionRef: rec.transactionRef || rec.application?.razorpayPaymentId,
      };
    }
  } catch {}

  return { recovered: false };
}

export interface StartExistingAppPaymentParams {
  app: Application;
  user?: UserProfile | null;
  gateways?: PaymentGateway[];
  onStateChange?: (state: 'idle' | 'creating_order' | 'checkout_open' | 'verifying') => void;
  onSuccess: (result: {
    application: Application;
    transactionRef?: string;
    alreadyPaid?: boolean;
  }) => void;
  onCancel?: (message?: string) => void;
  onError: (error: Error | string) => void;
}

/**
 * Shared server-authoritative Razorpay payment orchestration for existing
 * pending/failed applications (Pay After Work & My Applications / Application Details).
 */
export async function startExistingApplicationOnlinePayment(
  params: StartExistingAppPaymentParams
): Promise<void> {
  const { app, user, gateways = [], onStateChange, onSuccess, onCancel, onError } = params;

  if (!app?.id) {
    onError('Invalid application selected.');
    return;
  }

  if (activeAppPaymentIds.has(app.id)) {
    return;
  }

  activeAppPaymentIds.add(app.id);
  onStateChange?.('creating_order');

  let checkoutOpened = false;
  let verifying = false;

  const releaseLock = () => {
    activeAppPaymentIds.delete(app.id);
    onStateChange?.('idle');
  };

  try {
    // 1. Check authoritative status before creating/opening checkout
    const statusRes = await getApplicationPaymentStatusApi(app.id);
    if (statusRes.paymentStatus === 'completed' && statusRes.application) {
      clearPendingPaymentSession(app.id);
      releaseLock();
      onSuccess({
        application: statusRes.application,
        transactionRef: statusRes.transactionRef || statusRes.razorpayPaymentId || undefined,
        alreadyPaid: true,
      });
      return;
    }

    if (!statusRes.payableOnline) {
      throw new Error(statusRes.payableReason || 'This application is not eligible for online payment.');
    }

    // 2. Create or reuse server-bound Razorpay order (authoritative charge from server)
    const orderRes = await createExistingApplicationPaymentOrderApi(app.id);
    if (orderRes.alreadyPaid && orderRes.application) {
      clearPendingPaymentSession(app.id);
      releaseLock();
      onSuccess({
        application: orderRes.application,
        transactionRef: orderRes.transactionRef || orderRes.application.razorpayPaymentId,
        alreadyPaid: true,
      });
      return;
    }

    const razorpayOrderId = orderRes.razorpayOrderId || orderRes.order_id;
    const amountPaise = Number(orderRes.amount);
    if (!razorpayOrderId || !Number.isInteger(amountPaise) || amountPaise <= 0) {
      throw new Error(orderRes.error || 'Unable to initialize Razorpay payment order.');
    }

    // 3. Load Razorpay Checkout script
    const scriptLoaded = await loadRazorpayScript(12000);
    if (!scriptLoaded || !window.Razorpay) {
      throw new Error('Payment gateway could not load. Please check your connection and try again.');
    }

    const activeRazorpay = gateways.find((g) => g.type === 'razorpay' && g.active);
    const key = orderRes.keyId || activeRazorpay?.credentials?.keyId || getRazorpayKeyId();
    if (!key) {
      throw new Error('Payment gateway key is not configured. Please contact support.');
    }

    savePendingPaymentSession(app.id, 'existing');

    const options = {
      key,
      amount: amountPaise,
      currency: orderRes.currency || 'INR',
      order_id: razorpayOrderId,
      name: 'India Cyber Cafe',
      description: app.subserviceName
        ? `${app.serviceName} — ${app.subserviceName}`
        : `Payment for ${app.serviceName}`,
      prefill: {
        name: app.name || user?.name || '',
        email: app.email || user?.email || '',
        contact: app.phone || user?.phone || '',
      },
      handler: async (response: any) => {
        if (verifying) return;
        verifying = true;
        onStateChange?.('verifying');
        try {
          const verifyRes = await verifyExistingApplicationPaymentApi(app.id, {
            razorpay_payment_id: response.razorpay_payment_id,
            razorpay_order_id: response.razorpay_order_id || razorpayOrderId,
            razorpay_signature: response.razorpay_signature,
          });
          clearPendingPaymentSession(app.id);
          const updatedApp: Application = verifyRes.application || {
            ...app,
            paymentStatus: 'completed',
            paymentMethod: 'razorpay',
            originalPaymentMethod: app.originalPaymentMethod || app.paymentMethod,
            razorpayPaymentId: response.razorpay_payment_id,
            razorpayOrderId: response.razorpay_order_id || razorpayOrderId,
            transactionRef: verifyRes.transactionRef || response.razorpay_payment_id,
            paidAt: verifyRes.paidAt || new Date().toISOString(),
          };
          releaseLock();
          onSuccess({
            application: updatedApp,
            transactionRef: verifyRes.transactionRef || response.razorpay_payment_id,
          });
        } catch (verifyErr: any) {
          // Attempt recovery in case network dropped after gateway capture
          const rec = await recoverApplicationPaymentApi(app.id).catch(() => null);
          if (rec?.verified && rec?.application) {
            clearPendingPaymentSession(app.id);
            releaseLock();
            onSuccess({
              application: rec.application as Application,
              transactionRef: rec.transactionRef || rec.application?.razorpayPaymentId,
            });
            return;
          }
          releaseLock();
          onError(
            verifyErr instanceof Error
              ? verifyErr
              : new Error('Payment could not be verified yet. Please refresh before retrying.')
          );
        }
      },
      modal: {
        ondismiss: async () => {
          if (verifying) return;
          const rec = await recoverApplicationPaymentApi(app.id).catch(() => null);
          if (rec?.verified && rec?.application) {
            clearPendingPaymentSession(app.id);
            releaseLock();
            onSuccess({
              application: rec.application as Application,
              transactionRef: rec.transactionRef || rec.application?.razorpayPaymentId,
            });
            return;
          }
          releaseLock();
          onCancel?.("Payment was cancelled. You can pay anytime from My Applications.");
        },
      },
      theme: { color: '#FF9933' },
    };

    const rzp = new (window as any).Razorpay({ ...options, webview_intent: true });
    if (typeof rzp?.on === 'function') {
      rzp.on('payment.failed', (failureResp: any) => {
        if (verifying) return;
        releaseLock();
        onError(
          failureResp?.error?.description ||
            failureResp?.error?.reason ||
            'Payment failed. Please try again.'
        );
      });
    }

    checkoutOpened = true;
    onStateChange?.('checkout_open');
    rzp.open();
  } catch (err: any) {
    if (!checkoutOpened) {
      releaseLock();
    }
    onError(err instanceof Error ? err : new Error(String(err || 'Unable to start payment.')));
  }
}

export interface StartNewAppPaymentParams {
  serviceId: string;
  serviceName: string;
  subserviceName?: string;
  details: Record<string, any>;
  phone: string;
  clientRequestId: string;
  user: UserProfile;
  gateways: PaymentGateway[];
  signal?: AbortSignal;
  onVerifyingChange?: (verifying: boolean) => void;
  onSuccess: (result: { application?: Application; appId: string; transactionRef?: string }) => void;
  onCancel?: (message?: string) => void;
  onError: (error: Error | string) => void;
}

/**
 * Shared server-authoritative Razorpay payment orchestration for new upfront
 * service applications submitted from Apply.tsx.
 */
export async function startNewApplicationOnlinePayment(
  params: StartNewAppPaymentParams
): Promise<void> {
  const {
    serviceId,
    serviceName,
    subserviceName,
    details,
    phone,
    clientRequestId,
    user,
    gateways,
    signal,
    onVerifyingChange,
    onSuccess,
    onCancel,
    onError,
  } = params;

  const createRes = await createApplicationPaymentApi(
    {
      serviceId,
      subserviceName,
      details,
      phone,
      clientRequestId,
    },
    { signal }
  );

  if (!createRes?.razorpayOrderId || !createRes?.appId) {
    throw new Error(createRes?.error || 'Unable to start online payment right now.');
  }

  const scriptLoaded = await loadRazorpayScript(12000);
  if (!scriptLoaded || !window.Razorpay) {
    throw new Error('Payment system not available. Please refresh the page.');
  }

  const activeRazorpay = gateways.find((g) => g.type === 'razorpay' && g.active);
  const key = createRes.keyId || activeRazorpay?.credentials?.keyId || getRazorpayKeyId();
  if (!key) {
    throw new Error('Payment gateway is not configured right now. Your filled form details remain saved.');
  }

  savePendingPaymentSession(createRes.appId, 'new');

  let verifying = false;

  const options = {
    key,
    amount: createRes.amount,
    currency: createRes.currency || 'INR',
    order_id: createRes.razorpayOrderId,
    name: 'India Cyber Cafe',
    description: subserviceName ? `${serviceName} — ${subserviceName}` : `Payment for ${serviceName}`,
    prefill: {
      name: user.name,
      email: user.email,
      contact: phone || '',
    },
    handler: async (response: any) => {
      if (verifying) return;
      verifying = true;
      onVerifyingChange?.(true);

      try {
        const confirmRes = await confirmApplicationPaymentApi(createRes.appId, {
          razorpay_payment_id: response.razorpay_payment_id,
          razorpay_order_id: response.razorpay_order_id || createRes.razorpayOrderId,
          razorpay_signature: response.razorpay_signature,
        });

        if (!confirmRes?.verified) {
          throw new Error(confirmRes?.error || 'Payment verification failed');
        }

        clearPendingPaymentSession(createRes.appId);
        onVerifyingChange?.(false);
        onSuccess({
          appId: createRes.appId,
          application: confirmRes.application as Application | undefined,
          transactionRef: confirmRes.transactionRef || response.razorpay_payment_id,
        });
      } catch (err: any) {
        const recovered = await recoverApplicationPaymentApi(createRes.appId).catch(() => null);
        if (recovered?.verified) {
          clearPendingPaymentSession(createRes.appId);
          onVerifyingChange?.(false);
          onSuccess({
            appId: createRes.appId,
            application: recovered.application as Application | undefined,
            transactionRef: recovered.transactionRef || recovered.application?.razorpayPaymentId,
          });
          return;
        }
        verifying = false;
        onVerifyingChange?.(false);
        onError(
          err instanceof Error
            ? err
            : new Error('Payment could not be verified. Please check Track Applications before retrying.')
        );
      }
    },
    modal: {
      ondismiss: async () => {
        if (verifying) return;
        const recovered = await recoverApplicationPaymentApi(createRes.appId).catch(() => null);
        if (recovered?.verified) {
          clearPendingPaymentSession(createRes.appId);
          onVerifyingChange?.(false);
          onSuccess({
            appId: createRes.appId,
            application: recovered.application as Application | undefined,
            transactionRef: recovered.transactionRef || recovered.application?.razorpayPaymentId,
          });
          return;
        }
        onVerifyingChange?.(false);
        onCancel?.("Payment was cancelled. You can try again whenever you're ready.");
      },
    },
    theme: { color: '#FF9933' },
  };

  const rzp = new (window as any).Razorpay({ ...options, webview_intent: true });
  if (typeof rzp?.on === 'function') {
    rzp.on('payment.failed', (failureResp: any) => {
      verifying = false;
      onVerifyingChange?.(false);
      onError(
        failureResp?.error?.description ||
          failureResp?.error?.reason ||
          'Payment failed. Please try again.'
      );
    });
  }
  rzp.open();
}
