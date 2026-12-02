import type { Application, SubService } from '../types';

export type ApplicationPaymentMethod = 'razorpay' | 'pay_after_work' | 'cash' | 'free';
export type NormalizedPaymentStatus = 'pending' | 'completed' | 'failed' | 'refunded';

const CANONICAL_METHOD_ORDER: readonly ApplicationPaymentMethod[] = [
  'razorpay',
  'pay_after_work',
  'cash',
  'free',
];

const VALID_METHODS = new Set<string>(CANONICAL_METHOD_ORDER);

/**
 * Normalizes raw payment methods configured on a service/subservice without
 * ever injecting disabled payment methods (no Razorpay bypass).
 */
export function normalizeSubServicePaymentMethods(
  subservice?: Pick<SubService, 'charge' | 'paymentMethods'> | null
): ApplicationPaymentMethod[] {
  const charge = Math.max(0, Number(subservice?.charge) || 0);
  const rawList = Array.isArray(subservice?.paymentMethods) ? subservice!.paymentMethods : [];
  const expanded = new Set<ApplicationPaymentMethod>();

  for (const raw of rawList) {
    const normalized = String(raw || '').trim().toLowerCase();
    if (!normalized) continue;
    if (normalized === 'both') {
      expanded.add('razorpay');
      expanded.add('cash');
    } else if (normalized === 'online') {
      expanded.add('razorpay');
    } else if (VALID_METHODS.has(normalized)) {
      expanded.add(normalized as ApplicationPaymentMethod);
    }
  }

  if (charge <= 0) {
    // Zero-charge subservice cannot launch Razorpay; submit as free.
    return ['free'];
  }

  // Paid subservice cannot be submitted as free.
  expanded.delete('free');

  if (expanded.size === 0) {
    // Legacy subservice with missing paymentMethods array defaults conservatively to cash
    // unless explicitly configured otherwise.
    return ['cash'];
  }

  return CANONICAL_METHOD_ORDER.filter((m) => expanded.has(m));
}

export interface ApplyPaymentFlowDecision {
  mode: 'direct' | 'select';
  methods: ApplicationPaymentMethod[];
  defaultMethod: ApplicationPaymentMethod;
  charge: number;
}

/**
 * Determines whether the Apply form should launch directly into a single
 * configured payment method or open the explicit Payment Selection UI.
 *
 * Rules:
 * - 2+ enabled methods (e.g., Razorpay + Pay After Work): ALWAYS 'select'
 * - 1 enabled method: 'direct' with that exact method
 * - Charge <= 0 / Free only: 'direct' with 'free'
 */
export function resolveApplyPaymentFlow(
  subservice?: Pick<SubService, 'charge' | 'paymentMethods'> | null
): ApplyPaymentFlowDecision {
  const charge = Math.max(0, Number(subservice?.charge) || 0);
  const methods = normalizeSubServicePaymentMethods(subservice);

  if (methods.length > 1) {
    return {
      mode: 'select',
      methods,
      defaultMethod: methods[0],
      charge,
    };
  }

  return {
    mode: 'direct',
    methods,
    defaultMethod: methods[0] || (charge <= 0 ? 'free' : 'cash'),
    charge,
  };
}

/**
 * Normalizes legacy and current paymentStatus strings on an Application record.
 */
export function normalizeApplicationPaymentStatus(
  app?: Partial<Application> | null
): NormalizedPaymentStatus {
  if (!app) return 'pending';
  const raw = String(app.paymentStatus || '').trim().toLowerCase();

  if (raw === 'completed' || raw === 'paid' || raw === 'captured' || raw === 'success') {
    return 'completed';
  }
  if (raw === 'refunded') {
    return 'refunded';
  }
  if (raw === 'failed') {
    return 'failed';
  }
  if (raw === 'pending' || raw === 'unpaid' || raw === 'initiated') {
    return 'pending';
  }

  // Legacy record without paymentStatus field
  const charge = Math.max(0, Number(app.charge) || 0);
  const method = String(app.paymentMethod || '').trim().toLowerCase();
  if (charge <= 0 || method === 'free') {
    return 'completed';
  }
  return 'pending';
}

/**
 * Checks whether an existing application is eligible for customer online
 * Razorpay payment ("Pay Now — ₹[Amount]") in My Applications and Application Details.
 */
export function isApplicationPayableOnline(
  app?: Partial<Application> | null
): boolean {
  if (!app) return false;

  const appStatus = String(app.status || '').trim().toLowerCase();
  if (appStatus === 'rejected' || appStatus === 'cancelled' || appStatus === 'canceled') {
    return false;
  }

  const charge = Number(app.charge);
  if (!Number.isFinite(charge) || charge <= 0) {
    return false;
  }

  const payStatus = normalizeApplicationPaymentStatus(app);
  if (payStatus === 'completed' || payStatus === 'refunded') {
    return false;
  }

  const method = String(app.paymentMethod || '').trim().toLowerCase();
  if (method === 'free' || method === 'cash') {
    return false;
  }

  // Eligible methods: pay_after_work, razorpay, online, or legacy empty/unspecified method
  return (
    method === '' ||
    method === 'pay_after_work' ||
    method === 'razorpay' ||
    method === 'online'
  );
}

export function formatPaymentMethodLabel(method?: string | null): string {
  const normalized = String(method || '').trim().toLowerCase();
  switch (normalized) {
    case 'razorpay':
    case 'online':
      return 'Online Payment (Razorpay)';
    case 'pay_after_work':
      return 'Pay After Work';
    case 'cash':
      return 'Cash / Pay at Center';
    case 'free':
      return 'Free Service';
    default:
      return normalized ? normalized.replace(/_/g, ' ') : 'Not Specified';
  }
}

export function formatPaymentStatusLabel(app?: Partial<Application> | null): string {
  const status = normalizeApplicationPaymentStatus(app);
  switch (status) {
    case 'completed':
      return 'Paid';
    case 'refunded':
      return 'Refunded';
    case 'failed':
      return 'Failed';
    default:
      return 'Pending';
  }
}

export function formatRupees(amount: unknown): string {
  const num = Number(amount);
  if (!Number.isFinite(num) || num <= 0) return '₹0';
  return Number.isInteger(num)
    ? `₹${num.toLocaleString('en-IN')}`
    : `₹${num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
