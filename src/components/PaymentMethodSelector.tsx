import React, { useEffect } from 'react';
import { motion } from 'motion/react';
import { IconRenderer } from './Icons';
import {
  type ApplicationPaymentMethod,
  formatRupees,
} from '../utils/applicationPaymentRules';

export interface PaymentMethodOptionMeta {
  id: ApplicationPaymentMethod;
  title: string;
  tag: string;
  description: string;
  icon: string;
  confirmLabel: (charge: number) => string;
}

const PAYMENT_METHOD_META: Record<ApplicationPaymentMethod, PaymentMethodOptionMeta> = {
  razorpay: {
    id: 'razorpay',
    title: 'Pay Online — Razorpay',
    tag: 'Online Payment',
    description: 'Pay securely now using UPI, Debit/Credit Card, NetBanking, or Wallets.',
    icon: 'credit-card',
    confirmLabel: (charge) => `Continue to Pay ${formatRupees(charge)}`,
  },
  pay_after_work: {
    id: 'pay_after_work',
    title: 'Pay After Work',
    tag: 'Payment After Service',
    description: 'Submit your application now with ₹0 upfront and pay online later from My Applications.',
    icon: 'clock',
    confirmLabel: () => 'Confirm & Submit Application',
  },
  cash: {
    id: 'cash',
    title: 'Cash / Pay at Center',
    tag: 'Offline Payment',
    description: 'Submit your application now and pay the service charge directly at India Cyber Cafe.',
    icon: 'wallet',
    confirmLabel: () => 'Confirm & Submit Application',
  },
  free: {
    id: 'free',
    title: 'Free Service',
    tag: 'No Fee Required',
    description: 'Submit your application directly without any service charge.',
    icon: 'check-circle',
    confirmLabel: () => 'Confirm & Submit Application',
  },
};

interface PaymentMethodSelectorProps {
  isOpen: boolean;
  serviceName: string;
  subserviceName?: string;
  charge: number;
  methods: ApplicationPaymentMethod[];
  selectedMethod: ApplicationPaymentMethod | null;
  onSelectMethod: (method: ApplicationPaymentMethod) => void;
  onConfirm: () => void;
  onClose: () => void;
  submitting?: boolean;
  error?: string | null;
}

export function PaymentMethodSelector({
  isOpen,
  serviceName,
  subserviceName,
  charge,
  methods,
  selectedMethod,
  onSelectMethod,
  onConfirm,
  onClose,
  submitting = false,
  error = null,
}: PaymentMethodSelectorProps) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, submitting, onClose]);

  if (!isOpen || methods.length === 0) return null;

  const selectedMeta = selectedMethod ? PAYMENT_METHOD_META[selectedMethod] : null;

  return (
    <div
      className="fixed inset-0 z-[2500] bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="payment-selector-title"
      data-testid="payment-method-selector-modal"
    >
      <motion.div
        initial={{ scale: 0.95, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ duration: 0.18 }}
        className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-lg shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh]"
      >
        {/* Header */}
        <div className="px-5 py-4 sm:px-6 sm:py-5 border-b border-slate-100 flex items-start justify-between gap-3 bg-slate-50/70">
          <div className="min-w-0">
            <h3 id="payment-selector-title" className="text-lg sm:text-xl font-bold text-navy">
              Choose Payment Method
            </h3>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5 truncate">
              {subserviceName ? `${serviceName} — ${subserviceName}` : serviceName}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close payment method selection"
            data-testid="payment-selector-close-btn"
            className="p-1.5 rounded-full text-slate-400 hover:text-navy hover:bg-slate-200/60 transition-colors disabled:opacity-40"
          >
            <IconRenderer name="x" className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6 space-y-5 overflow-y-auto">
          {/* Service Charge Summary */}
          <div className="rounded-xl bg-navy/5 border border-navy/10 px-4 py-3.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Service Charge
              </div>
              <div className="text-xs sm:text-sm text-navy font-semibold truncate mt-0.5">
                {subserviceName || serviceName}
              </div>
            </div>
            <div
              className="text-xl sm:text-2xl font-extrabold text-primary shrink-0"
              data-testid="payment-selector-charge"
            >
              {formatRupees(charge)}
            </div>
          </div>

          {/* Options */}
          <div
            className="space-y-3"
            role="radiogroup"
            aria-label="Available payment methods"
          >
            {methods.map((method) => {
              const meta = PAYMENT_METHOD_META[method];
              const isSelected = selectedMethod === method;
              return (
                <button
                  key={method}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  disabled={submitting}
                  data-testid={`payment-option-${method}`}
                  onClick={() => onSelectMethod(method)}
                  className={`w-full text-left p-4 rounded-xl border-2 transition-all flex items-start gap-3.5 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                    isSelected
                      ? 'border-primary bg-primary/5 shadow-sm ring-2 ring-primary/15'
                      : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/70'
                  }`}
                >
                  <div
                    className={`mt-0.5 w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors ${
                      isSelected ? 'border-primary bg-primary' : 'border-slate-300 bg-white'
                    }`}
                  >
                    {isSelected && <span className="w-2 h-2 rounded-full bg-white" />}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-navy text-sm sm:text-base flex items-center gap-2">
                        <IconRenderer
                          name={meta.icon}
                          className={`w-4 h-4 shrink-0 ${isSelected ? 'text-primary' : 'text-slate-500'}`}
                        />
                        <span>{meta.title}</span>
                      </span>
                      <span
                        className={`text-[10px] sm:text-[11px] font-bold px-2 py-0.5 rounded-md border ${
                          isSelected
                            ? 'bg-primary/15 text-primary border-primary/30'
                            : 'bg-slate-100 text-slate-600 border-slate-200'
                        }`}
                      >
                        {meta.tag}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed mt-1.5">
                      {meta.description}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>

          {error && (
            <div
              role="alert"
              data-testid="payment-selector-error"
              className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-xs sm:text-sm text-red-700 font-medium flex items-start gap-2.5"
            >
              <IconRenderer name="alert-circle" className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-4 sm:px-6 border-t border-slate-100 bg-slate-50/60 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="px-4 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-700 font-bold text-xs sm:text-sm hover:bg-slate-100 transition-colors disabled:opacity-50"
          >
            Back to Form
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={!selectedMethod || submitting}
            data-testid="payment-selector-confirm-btn"
            className="btn-primary px-5 py-2.5 sm:py-3 text-xs sm:text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {submitting ? (
              <>
                <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                <span>Processing...</span>
              </>
            ) : (
              <span>
                {selectedMeta ? selectedMeta.confirmLabel(charge) : 'Select a Payment Option'}
              </span>
            )}
          </button>
        </div>
      </motion.div>
    </div>
  );
}
