import React, { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { User as FirebaseUser } from 'firebase/auth';
import { Service, UserProfile, SubService, PaymentGateway } from '../types';
import { IconRenderer } from '../components/Icons';
import { SelectDropdown } from '../components/SelectDropdown';
import { secureUrl } from '../utils/secureUrl';
import { showToast } from '../components/Toast';
import { auth } from '../firebase';
import {
  createApplicationApi,
  uploadApplicationAttachmentApi,
} from '../services/emailService';
import {
  startNewApplicationOnlinePayment,
  recoverPendingApplicationPaymentIfAny,
} from '../services/applicationPaymentService';
import {
  MAX_SERVICE_FILE_SIZE,
  uploadFileWithRetry,
  uploadFilesBounded,
} from '../services/uploadService';
import { useSubmissionLifecycle } from '../hooks/useSubmissionLifecycle';
import { SEO } from '../components/SEO';
import { ShareButton } from '../components/ShareButton';
import { PaymentMethodSelector } from '../components/PaymentMethodSelector';
import { getServiceShareData, getSubServiceShareData } from '../utils/shareUtils';
import { loadRazorpayScript } from '../services/razorpayService';
import { sanitizeFormData } from '../utils/sanitizer';
import { ApplySkeleton } from '../components/Skeleton';
import { loadDraft, saveDraftData, saveDraftFiles, clearDraft, purgeExpiredDrafts } from '../utils/applyDraftStore';
import { getFriendlyErrorMessage } from '../utils/errorHandler';
import { buildSubserviceDescription, buildSubserviceFaqs, buildFaqStructuredData } from '../utils/seoContent';
import {
  type ApplicationPaymentMethod,
  formatRupees,
  resolveApplyPaymentFlow,
} from '../utils/applicationPaymentRules';

interface ApplyProps {
  services: Service[];
  user: UserProfile | null;
  authUser?: FirebaseUser | null;
  authLoading?: boolean;
  profileUnavailable?: boolean;
  userDisabled?: boolean;
  gateways: PaymentGateway[];
  onLoginClick?: () => void;
  onSuccess: () => void;
  isLoading?: boolean;
  error?: Error | null;
  onRetry?: () => void;
}

export function Apply({
  services,
  user,
  authUser,
  authLoading = false,
  profileUnavailable = false,
  userDisabled = false,
  gateways,
  onLoginClick,
  onSuccess,
  isLoading = false,
  error = null,
  onRetry,
}: ApplyProps) {
  const { serviceId, subserviceName } = useParams<{ serviceId: string; subserviceName: string }>();
  const navigate = useNavigate();
  const isAuthenticated = authUser !== undefined
    ? Boolean(authUser && user && !userDisabled)
    : Boolean(user && !userDisabled);
  
  const service = services.find(s => s.id === serviceId);
  const [selectedSubService, setSelectedSubService] = useState<SubService | null>(null);
  const [subServiceNotFound, setSubServiceNotFound] = useState(false);
  const [formData, setFormData] = useState<Record<string, any>>({});
  const [files, setFiles] = useState<Record<string, File[]>>({});
  // Per-field upload status (keyed by field label) for clear visual feedback
  const [fileStatus, setFileStatus] = useState<Record<string, { state: 'uploading' | 'uploaded' | 'error'; message?: string }>>({});
  const [declarationChecked, setDeclarationChecked] = useState(false);
  const [paymentProcessing, setPaymentProcessing] = useState(false);
  const paymentProcessingRef = useRef(false);
  const uploadedFileUrlCacheRef = useRef<Map<string, string>>(new Map());
  const isMountedRef = useRef(true);
  const [uploadProgress, setUploadProgress] = useState<{ current: number; total: number; percent: number }>({
    current: 0,
    total: 0,
    percent: 0,
  });

  // Explicit payment method selection modal state (used when 2+ payment methods are enabled)
  const [isPaymentSelectorOpen, setIsPaymentSelectorOpen] = useState(false);
  const [selectedPaymentMethod, setSelectedPaymentMethod] = useState<ApplicationPaymentMethod | null>(null);
  const [paymentSelectorError, setPaymentSelectorError] = useState<string | null>(null);
  const preparedSubmissionRef = useRef<{
    sanitizedDetails: Record<string, any>;
    applicantPhone: string;
    subserviceName?: string;
    charge: number;
    methods: ApplicationPaymentMethod[];
  } | null>(null);

  const {
    isSubmitting: loading,
    submittingRef,
    runSubmission,
    rotateIdempotencyKey,
  } = useSubmissionLifecycle();

  const paymentFlow = resolveApplyPaymentFlow(selectedSubService);

  useEffect(() => {
    rotateIdempotencyKey();
    setIsPaymentSelectorOpen(false);
    setSelectedPaymentMethod(null);
    setPaymentSelectorError(null);
    preparedSubmissionRef.current = null;
  }, [serviceId, subserviceName, rotateIdempotencyKey]);

  useEffect(() => {
    const flow = resolveApplyPaymentFlow(selectedSubService);
    if (selectedSubService && flow.methods.includes('razorpay') && flow.charge > 0) {
      void loadRazorpayScript(12000);
    }
  }, [selectedSubService]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Attempt crash/tab-close payment recovery if a paid service application was interrupted
  useEffect(() => {
    if (!isAuthenticated || !auth.currentUser) return;
    let cancelled = false;
    (async () => {
      const recovered = await recoverPendingApplicationPaymentIfAny();
      if (!cancelled && recovered.recovered) {
        showToast('Recovered your completed payment and confirmed your application!', 'success');
        onSuccess();
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isAuthenticated]);

  useEffect(() => {
    if (!paymentProcessing) return;

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [paymentProcessing]);

  const slugify = (text: string) => text.toLowerCase().trim().replace(/[^\w\s-]/g, '').replace(/[\s_-]+/g, '-').replace(/^-+|-+$/g, '');

  useEffect(() => {
    if (service && subserviceName) {
      const sub = service.subservices.find(ss => 
        slugify(ss.name) === subserviceName
      );
      if (sub) {
        setSelectedSubService(sub);
        setSubServiceNotFound(false);
      } else {
        setSubServiceNotFound(true);
      }
    }
  }, [service, subserviceName]);

  // ---------- Draft persistence (survives reload / tab close / minimise) ----------
  const draftKey = serviceId ? `apply:${serviceId}` : '';
  const currentSubName = selectedSubService?.name || '';
  const [draftHydratedFor, setDraftHydratedFor] = useState<string | null>(null);
  const [draftRestored, setDraftRestored] = useState(false);
  const latestDraftRef = useRef({ formData, files, subName: currentSubName });
  latestDraftRef.current = { formData, files, subName: currentSubName };
  const hydrationTarget = draftKey && service ? `${draftKey}|${currentSubName}` : null;
  const readyToHydrate = Boolean(
    hydrationTarget && (service!.subservices.length === 0 || selectedSubService || (!subserviceName))
  );

  useEffect(() => {
    void purgeExpiredDrafts();
  }, []);

  useEffect(() => {
    if (!readyToHydrate || !hydrationTarget || draftHydratedFor === hydrationTarget) return;
    // Wait for the URL's sub-service to resolve before restoring.
    if (subserviceName && !selectedSubService && !subServiceNotFound) return;
    let cancelled = false;
    (async () => {
      const draft = await loadDraft(draftKey);
      if (cancelled) return;
      if (draft && draft.subserviceName === currentSubName) {
        const hasData = Object.keys(draft.formData).length > 0;
        const hasFiles = Object.keys(draft.files).length > 0;
        if (hasData) setFormData(prev => ({ ...draft.formData, ...prev }));
        if (hasFiles) setFiles(prev => ({ ...draft.files, ...prev }));
        if (hasData || hasFiles) setDraftRestored(true);
      }
      setDraftHydratedFor(hydrationTarget);
    })();
    return () => {
      cancelled = true;
    };
  }, [readyToHydrate, hydrationTarget, draftHydratedFor, draftKey, currentSubName, subserviceName, selectedSubService, subServiceNotFound]);

  const draftReady = hydrationTarget !== null && draftHydratedFor === hydrationTarget;

  // Save typed values shortly after each change.
  useEffect(() => {
    if (!draftReady) return;
    const t = setTimeout(() => void saveDraftData(draftKey, currentSubName, formData), 400);
    return () => clearTimeout(t);
  }, [formData, draftReady, draftKey, currentSubName]);

  // Save selected files whenever the selection changes.
  useEffect(() => {
    if (!draftReady) return;
    void saveDraftFiles(draftKey, currentSubName, files);
  }, [files, draftReady, draftKey, currentSubName]);

  // Flush immediately when the tab is hidden, minimised or closed.
  useEffect(() => {
    if (!draftReady) return;
    const flush = () => {
      const { formData: fd, subName } = latestDraftRef.current;
      void saveDraftData(draftKey, subName, fd);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', flush);
    };
  }, [draftReady, draftKey]);

  const discardDraft = () => {
    if (draftKey) void clearDraft(draftKey);
    setFormData({});
    setFiles({});
    setFileStatus({});
    setDraftRestored(false);
    document.querySelectorAll<HTMLInputElement>('input[type="file"][id^="file-"]').forEach(input => {
      input.value = '';
    });
  };

  const handleApplicationSuccess = () => {
    if (draftKey) void clearDraft(draftKey);
    setDraftRestored(false);
    onSuccess();
  };

  if (isLoading) {
    return <ApplySkeleton />;
  }

  if (error) {
    return (
      <div className="text-center py-20">
        <IconRenderer name="alert-circle" className="w-16 h-16 text-red-400 mx-auto mb-4" />
        <h2 className="text-2xl font-bold text-slate-600 mb-2">Failed to Load Services</h2>
        <p className="text-slate-500 text-sm mb-6">{getFriendlyErrorMessage(error, 'An error occurred while loading services.')}</p>
        <button onClick={onRetry} className="btn-primary">Retry</button>
      </div>
    );
  }

  if (!service) {
    return (
      <div className="text-center py-20">
        <h2 className="text-2xl font-bold text-navy">Service Not Found</h2>
        <button onClick={() => navigate('/services')} className="btn-primary mt-4">Back to Services</button>
      </div>
    );
  }

  const handleInputChange = (label: string, value: any) => {
    setFormData(prev => ({ ...prev, [label]: value }));
  };

  const isAcceptedFile = (file: File, accept?: string) => {
    if (!accept?.trim()) return true;

    const fileName = file.name.toLowerCase();
    const fileType = file.type.toLowerCase();
    return accept.split(',').some(value => {
      const rule = value.trim().toLowerCase();
      if (!rule) return false;
      if (rule.startsWith('.')) return fileName.endsWith(rule);
      if (rule.endsWith('/*')) return fileType.startsWith(`${rule.slice(0, -1)}`);
      return fileType === rule;
    });
  };

  const handleFileChange = (label: string, selectedFiles: FileList | null, multiple: boolean, accept?: string) => {
    const selected = Array.from(selectedFiles || []);
    const validFiles = selected.filter(file => file.size <= MAX_SERVICE_FILE_SIZE);
    const oversizedFiles = selected.filter(file => file.size > MAX_SERVICE_FILE_SIZE);
    const invalidFiles = validFiles.filter(file => !isAcceptedFile(file, accept));
    const acceptedFiles = validFiles.filter(file => isAcceptedFile(file, accept));
    if (oversizedFiles.length > 0) {
      showToast(`File "${oversizedFiles[0].name}" exceeds the 5 MB limit.`, 'error');
    }
    if (invalidFiles.length > 0) {
      showToast(`File "${invalidFiles[0].name}" is not an accepted file type.`, 'error');
    }

    setFiles(prev => {
      if (multiple) {
        return { ...prev, [label]: [...(prev[label] || []), ...acceptedFiles] };
      }
      return acceptedFiles.length > 0 ? { ...prev, [label]: acceptedFiles.slice(0, 1) } : prev;
    });

    setFileStatus(prev => {
      const next = { ...prev };
      if (acceptedFiles.length > 0) {
        delete next[label];
      } else if (oversizedFiles.length > 0) {
        next[label] = { state: 'error', message: `"${oversizedFiles[0].name}" is larger than 5 MB. Please choose a smaller file.` };
      } else if (invalidFiles.length > 0) {
        next[label] = { state: 'error', message: `"${invalidFiles[0].name}" is not an accepted file type.` };
      }
      return next;
    });
  };

  const clearFileStatus = (label: string) => {
    setFileStatus(prev => {
      if (!prev[label]) return prev;
      const next = { ...prev };
      delete next[label];
      return next;
    });
  };

  const removeFile = (label: string, fileIndex: number, inputId: string) => {
    setFiles(prev => {
      const remaining = (prev[label] || []).filter((_, index) => index !== fileIndex);
      const next = { ...prev };
      if (remaining.length > 0) next[label] = remaining;
      else delete next[label];
      return next;
    });
    clearFileStatus(label);
    const input = document.getElementById(inputId) as HTMLInputElement | null;
    if (input) input.value = '';
  };

  const formatFileSize = (bytes: number) => {
    if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  const executeApplicationSubmission = async (params: {
    method: ApplicationPaymentMethod;
    sanitizedDetails: Record<string, any>;
    applicantPhone: string;
    subserviceName?: string;
    idempotencyKey: string;
    signal: AbortSignal;
  }) => {
    const { method, sanitizedDetails, applicantPhone, subserviceName: subName, idempotencyKey, signal } = params;

    if (method === 'razorpay') {
      if (!user) {
        throw new Error('Please login to proceed with online payment.');
      }

      await startNewApplicationOnlinePayment({
        serviceId: service.id,
        serviceName: service.name,
        subserviceName: subName,
        details: sanitizedDetails,
        phone: applicantPhone,
        clientRequestId: idempotencyKey,
        user,
        gateways,
        signal,
        onVerifyingChange: (verifying) => {
          paymentProcessingRef.current = verifying;
          if (isMountedRef.current) setPaymentProcessing(verifying);
        },
        onSuccess: () => {
          if (isMountedRef.current) {
            setIsPaymentSelectorOpen(false);
            setPaymentSelectorError(null);
            preparedSubmissionRef.current = null;
          }
          rotateIdempotencyKey();
          showToast('Application Submitted Successfully!', 'success');
          handleApplicationSuccess();
        },
        onCancel: (msg) => {
          showToast(msg || "Payment was cancelled. You can try again whenever you're ready.", 'info');
        },
        onError: (err) => {
          showToast(err, 'error', 'Payment could not be completed. Please try again.');
        },
      });

      if (isMountedRef.current) {
        setIsPaymentSelectorOpen(false);
        setPaymentSelectorError(null);
      }
      return;
    }

    await createApplicationApi(
      {
        serviceId: service.id,
        subserviceName: subName,
        paymentMethod: method,
        details: sanitizedDetails,
        phone: applicantPhone,
        clientRequestId: idempotencyKey,
      },
      { signal }
    );

    if (isMountedRef.current) {
      setIsPaymentSelectorOpen(false);
      setPaymentSelectorError(null);
      preparedSubmissionRef.current = null;
    }

    if (method === 'pay_after_work') {
      showToast('Application submitted with Pay After Work! You can pay anytime from My Applications.', 'success');
    } else {
      showToast('Application Submitted Successfully!', 'success');
    }
    handleApplicationSuccess();
  };

  const handleConfirmSelectedPaymentMethod = async () => {
    if (submittingRef.current || paymentProcessingRef.current) return;
    const prepared = preparedSubmissionRef.current;
    if (!prepared || !selectedPaymentMethod) {
      setPaymentSelectorError('Please select a payment option to continue.');
      return;
    }
    if (!prepared.methods.includes(selectedPaymentMethod)) {
      setPaymentSelectorError('Selected payment method is not enabled for this service.');
      return;
    }

    setPaymentSelectorError(null);
    const chosenMethod = selectedPaymentMethod;

    try {
      await runSubmission(
        async ({ signal, idempotencyKey, setPhase }) => {
          setPhase('submitting');
          await executeApplicationSubmission({
            method: chosenMethod,
            sanitizedDetails: prepared.sanitizedDetails,
            applicantPhone: prepared.applicantPhone,
            subserviceName: prepared.subserviceName,
            idempotencyKey,
            signal,
          });
        },
        { rotateKeyOnSuccess: chosenMethod !== 'razorpay' }
      );
    } catch (error: any) {
      if (error?.name !== 'AbortError') {
        const msg = getFriendlyErrorMessage(error, 'Unable to process your selection. Please try again.');
        if (isMountedRef.current) {
          setPaymentSelectorError(msg);
        }
        showToast(error, 'error', msg);
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || paymentProcessingRef.current) return;

    const currentAuthUser = auth.currentUser;
    if (!isAuthenticated || !user || !currentAuthUser) {
      showToast('Please login to submit your application and proceed to payment.', 'info');
      onLoginClick?.();
      return;
    }

    if (service.subservices.length > 0 && !selectedSubService) {
      showToast('Please select a sub-service', 'error');
      return;
    }

    if (!declarationChecked) {
      showToast('Please accept the privacy notice and declaration before proceeding.', 'error');
      return;
    }

    const oversizedFile = Object.values(files).flat().find(file => file.size > MAX_SERVICE_FILE_SIZE);
    if (oversizedFile) {
      showToast(`File "${oversizedFile.name}" exceeds the 5 MB limit.`, 'error');
      return;
    }

    const activeFields = selectedSubService?.fields && selectedSubService.fields.length > 0
      ? selectedSubService.fields
      : service.fields;

    for (let idx = 0; idx < activeFields.length; idx++) {
      const field = activeFields[idx];
      if (!field || field.required === false) continue;

      if (field.type === 'file') {
        if (!(files[field.label]?.length)) {
          showToast(`${field.label} is required.`, 'error');
          document.getElementById(`file-drop-${idx}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          return;
        }
        continue;
      }

      if (field.type === 'multiselect') {
        const val = formData[field.name || field.label];
        if (!Array.isArray(val) || val.length === 0) {
          showToast(`${field.label} is required.`, 'error');
          return;
        }
        continue;
      }

      const rawVal = formData[field.label] ?? formData[field.name || field.label];
      if (rawVal === undefined || rawVal === null || String(rawVal).trim().length === 0) {
        showToast(`${field.label} is required.`, 'error');
        const el = document.getElementById(`field-${idx}`) as HTMLElement | null;
        el?.focus?.();
        return;
      }
    }

    const decision = resolveApplyPaymentFlow(selectedSubService);

    try {
      await runSubmission(
        async ({ signal, idempotencyKey, setPhase, setProgress }) => {
          const uploadedFiles: Record<string, string | string[]> = {};
          const fileEntries = Object.entries(files) as [string, File[]][];
          const uploadTasks = fileEntries.flatMap(([label, fieldFiles]) => {
            const field = activeFields.find(activeField => activeField.label === label);
            const isMultiple = field?.multiple === true;
            return fieldFiles.map(file => ({ label, file, isMultiple }));
          });

          if (uploadTasks.length > 0) {
            setPhase('uploading');
            setUploadProgress({ current: 0, total: uploadTasks.length, percent: 0 });

            const labelTotals: Record<string, number> = {};
            const labelDone: Record<string, number> = {};
            uploadTasks.forEach(task => {
              labelTotals[task.label] = (labelTotals[task.label] || 0) + 1;
              labelDone[task.label] = 0;
            });
            const markFileStatus = (label: string, state: 'uploading' | 'uploaded' | 'error', message?: string) => {
              if (!isMountedRef.current) return;
              setFileStatus(prev => ({ ...prev, [label]: { state, message } }));
            };
            const markTaskUploaded = (label: string) => {
              labelDone[label] = (labelDone[label] || 0) + 1;
              markFileStatus(label, labelDone[label] >= labelTotals[label] ? 'uploaded' : 'uploading');
            };
            Object.keys(labelTotals).forEach(label => markFileStatus(label, 'uploading'));

            const uploadedUrls = await uploadFilesBounded(
              uploadTasks,
              async (task, _idx, reportItemProgress) => {
                const cacheKey = `${task.file.name}:${task.file.size}:${task.file.lastModified}`;
                const cachedUrl = uploadedFileUrlCacheRef.current.get(cacheKey);
                if (cachedUrl) {
                  reportItemProgress(100);
                  markTaskUploaded(task.label);
                  return cachedUrl;
                }
                let url = '';
                try {
                try {
                  url = await uploadFileWithRetry(task.file, {
                    category: 'applications',
                    maxSizeBytes: MAX_SERVICE_FILE_SIZE,
                    maxRetries: 0,
                    timeoutMs: 10000,
                    signal,
                    onProgress: reportItemProgress,
                  });
                } catch (storageErr: any) {
                  if (storageErr?.name === 'AbortError' || signal.aborted) {
                    throw storageErr;
                  }
                  // Resilient authenticated server fallback when Firebase Storage rules/CORS reject browser upload
                  url = await uploadApplicationAttachmentApi(task.file, {
                    signal,
                    timeoutMs: 30000,
                    onProgress: reportItemProgress,
                  });
                }
                } catch (uploadErr: any) {
                  if (uploadErr?.name === 'AbortError' || signal.aborted) {
                    if (isMountedRef.current) clearFileStatus(task.label);
                  } else {
                    markFileStatus(task.label, 'error', 'Upload failed. Please check your connection and submit again.');
                  }
                  throw uploadErr;
                }
                if (url) {
                  uploadedFileUrlCacheRef.current.set(cacheKey, url);
                  markTaskUploaded(task.label);
                } else {
                  markFileStatus(task.label, 'error', 'Upload failed. Please try again.');
                }
                return url;
              },
              {
                concurrency: 3,
                signal,
                onProgress: (completed, total, percent) => {
                  setProgress(percent);
                  if (isMountedRef.current) {
                    setUploadProgress({ current: completed, total, percent });
                  }
                },
              }
            );

            const groupedUrls: Record<string, { urls: string[]; isMultiple: boolean }> = {};
            uploadTasks.forEach((task, idx) => {
              if (!groupedUrls[task.label]) {
                groupedUrls[task.label] = { urls: [], isMultiple: task.isMultiple };
              }
              groupedUrls[task.label].urls.push(uploadedUrls[idx]);
            });
            for (const [label, entry] of Object.entries(groupedUrls)) {
              uploadedFiles[label] = entry.isMultiple ? entry.urls : entry.urls[0];
            }
          }

          const sanitizedDetails = sanitizeFormData({ ...formData, ...uploadedFiles });
          const applicantPhone =
            user.phone ||
            String(
              sanitizedDetails['Mobile Number'] ||
              sanitizedDetails['mobile'] ||
              sanitizedDetails['mobileNumber'] ||
              sanitizedDetails['Phone'] ||
              ''
            ).trim();

          // Multiple payment methods configured (e.g., Razorpay + Pay After Work):
          // ALWAYS require explicit user selection instead of auto-launching Razorpay.
          if (decision.mode === 'select') {
            preparedSubmissionRef.current = {
              sanitizedDetails,
              applicantPhone,
              subserviceName: selectedSubService?.name,
              charge: decision.charge,
              methods: decision.methods,
            };
            if (isMountedRef.current) {
              setSelectedPaymentMethod(null);
              setPaymentSelectorError(null);
              setIsPaymentSelectorOpen(true);
            }
            return;
          }

          setPhase('submitting');
          await executeApplicationSubmission({
            method: decision.defaultMethod,
            sanitizedDetails,
            applicantPhone,
            subserviceName: selectedSubService?.name,
            idempotencyKey,
            signal,
          });
        },
        { rotateKeyOnSuccess: decision.mode === 'direct' && decision.defaultMethod !== 'razorpay' }
      );
    } catch (error: any) {
      if (error?.name !== 'AbortError') {
        showToast(error, 'error', 'Something went wrong. Please try again.');
      }
    } finally {
      if (isMountedRef.current) {
        setUploadProgress({ current: 0, total: 0, percent: 0 });
      }
    }
  };

  const faqSourceFields = selectedSubService?.fields && selectedSubService.fields.length > 0
    ? selectedSubService.fields
    : (service.fields || []);
  const subserviceFaqs = selectedSubService
    ? buildSubserviceFaqs({
        serviceName: service.name,
        subserviceName: selectedSubService.name,
        charge: selectedSubService.charge,
        requiredFields: faqSourceFields.map((field: any) => field?.label || field?.name || ''),
      })
    : [];

  return (
    <div className="w-full px-2 sm:px-4 py-4 sm:py-8 pb-24 sm:pb-12 flex flex-col">
      {paymentProcessing && (
        <div className="fixed inset-0 z-[3000] flex items-center justify-center bg-slate-950/70 p-6 backdrop-blur-sm" role="alert" aria-live="assertive">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 text-center shadow-2xl sm:p-8">
            <div className="mx-auto mb-5 h-12 w-12 animate-spin rounded-full border-4 border-slate-200 border-t-primary" />
            <p className="text-base font-semibold leading-relaxed text-navy">Payment successful. Please wait while we confirm your payment and place your order. Do not refresh or go back.</p>
          </div>
        </div>
      )}
      <div className="max-w-2xl mx-auto w-full bg-white rounded-2xl sm:rounded-3xl shadow-xl mb-8">
        <div className="p-3 sm:p-6 md:p-10 space-y-4 sm:space-y-6 md:space-y-8">
          {(() => {
            const canonicalPath = selectedSubService
              ? `/services/${service.id}/${slugify(selectedSubService.name)}`
              : `/services/${service.id}/${subserviceName || ''}`;
            const canonicalUrl = `https://b.indiacybercafe.com${canonicalPath}`;
            const seoDescription = selectedSubService
              ? buildSubserviceDescription({ serviceName: service.name, subserviceName: selectedSubService.name, charge: selectedSubService.charge })
              : `Apply online for ${service.name} at India Cyber Cafe. Fast, secure & reliable digital assistance.`;
            const serviceSchema = {
              '@context': 'https://schema.org',
              '@type': 'Service',
              name: selectedSubService ? `${selectedSubService.name} (${service.name})` : service.name,
              description: seoDescription,
              provider: {
                '@type': 'Organization',
                name: 'India Cyber Cafe',
                url: 'https://b.indiacybercafe.com',
              },
              areaServed: 'IN',
              ...(selectedSubService ? {
                offers: {
                  '@type': 'Offer',
                  price: selectedSubService.charge || 0,
                  priceCurrency: 'INR',
                  url: canonicalUrl,
                },
              } : {}),
            };
            return (
              <SEO 
                title={selectedSubService ? `${selectedSubService.name} - ${service.name}` : `${service.name} - Apply Online`}
                description={seoDescription}
                keywords={`${selectedSubService?.name || ''}, ${service.name}, online application, India Cyber Cafe, apply online`}
                image={
                  selectedSubService?.imageType === 'url' && selectedSubService.image && !selectedSubService.image.toLowerCase().endsWith('.mp4')
                    ? selectedSubService.image
                    : (service.iconType === 'url' && service.icon && !service.icon.toLowerCase().endsWith('.mp4') ? service.icon : undefined)
                }
                url={canonicalUrl}
                ogType="article"
                structuredData={subserviceFaqs.length ? [serviceSchema, buildFaqStructuredData(subserviceFaqs)] : serviceSchema}
              />
            );
          })()}
          <div className="flex items-center justify-between gap-3">
            <button 
              onClick={() => navigate(`/services/${service.id}`)}
              className="flex items-center gap-1 sm:gap-2 text-navy font-bold hover:text-primary transition-all text-xs sm:text-sm md:text-base"
            >
              <IconRenderer name="arrow-left" className="w-3 h-3 sm:w-4 sm:h-4 md:w-5 md:h-5 shrink-0" />
              <span>Back</span>
            </button>

            <ShareButton
              data={selectedSubService ? getSubServiceShareData(service, selectedSubService) : getServiceShareData(service)}
              label="Share"
              variant="outline"
              size="sm"
              title={`Share ${selectedSubService?.name || service.name}`}
            />
          </div>

          <div className="text-center space-y-0.5 sm:space-y-1 md:space-y-2 mx-auto">
            <h1 className="text-lg sm:text-2xl md:text-3xl font-bold text-navy line-clamp-2 break-words">{service.name}</h1>
            <p className="text-[11px] sm:text-xs md:text-sm text-slate-500">Fill in the required details</p>
          </div>

          {!isAuthenticated && (
            authLoading ? (
              <div className="p-3 sm:p-4 bg-slate-50 border border-slate-200 rounded-xl sm:rounded-2xl flex items-center gap-3">
                <div className="w-4 h-4 border-2 border-primary border-t-transparent rounded-full animate-spin shrink-0" />
                <p className="text-xs sm:text-sm text-slate-600 font-medium">
                  Verifying your login status... Your filled form details remain saved.
                </p>
              </div>
            ) : authUser && userDisabled ? (
              <div className="p-3 sm:p-4 bg-red-50 border border-red-200 rounded-xl sm:rounded-2xl flex items-start gap-3">
                <IconRenderer name="lock" className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
                <div className="text-xs sm:text-sm text-red-800 space-y-1">
                  <p className="font-bold">Account Disabled</p>
                  <p>This account cannot submit applications or process payments. Please contact support.</p>
                </div>
              </div>
            ) : authUser && profileUnavailable ? (
              <div className="p-3 sm:p-4 bg-amber-50 border border-amber-200 rounded-xl sm:rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                  <IconRenderer name="circle-exclamation" className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                  <div className="text-xs sm:text-sm text-amber-900">
                    <p className="font-bold">Account profile could not be loaded</p>
                    <p className="text-amber-800">Please sign in again to submit your application. Your entered details remain preserved.</p>
                  </div>
                </div>
                {onLoginClick && (
                  <button
                    type="button"
                    onClick={onLoginClick}
                    className="btn-primary px-4 py-2 text-xs sm:text-sm shrink-0"
                  >
                    Sign In
                  </button>
                )}
              </div>
            ) : (
              <div
                data-testid="guest-login-banner"
                className="p-4 sm:p-5 bg-linear-to-r from-navy/5 via-primary/5 to-navy/5 border border-primary/25 rounded-xl sm:rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-primary/15 text-primary flex items-center justify-center shrink-0">
                    <IconRenderer name="lock" className="w-4 h-4 sm:w-5 sm:h-5" />
                  </div>
                  <div className="space-y-1 min-w-0">
                    <h2 className="text-sm sm:text-base font-bold text-navy">Login Required to Submit &amp; Pay</h2>
                    <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                      You can browse, fill out the entire form, and select documents now. Login is required to submit your application — your filled details and selected files will be kept safe.
                    </p>
                  </div>
                </div>
                {onLoginClick && (
                  <button
                    type="button"
                    onClick={onLoginClick}
                    data-testid="guest-banner-login-btn"
                    className="btn-primary px-5 py-2.5 text-xs sm:text-sm whitespace-nowrap shrink-0 flex items-center justify-center gap-2"
                  >
                    <IconRenderer name="user" className="w-4 h-4 shrink-0" />
                    <span>Login to Submit</span>
                  </button>
                )}
              </div>
            )
          )}

          {subServiceNotFound && (
            <div className="p-2 sm:p-3 md:p-4 bg-amber-50 border border-amber-200 rounded-lg sm:rounded-xl flex items-start gap-2 sm:gap-3 overflow-hidden">
              <IconRenderer name="circle-exclamation" className="w-4 h-4 sm:w-5 sm:h-5 text-amber-600 shrink-0 mt-0.5" />
              <div className="text-[10px] sm:text-xs md:text-sm text-amber-800 min-w-0">
                <p className="font-bold truncate">Sub-service not found</p>
                <p className="line-clamp-2">The requested link might be outdated. Select from below.</p>
              </div>
            </div>
          )}

          {draftRestored && (
            <div className="w-full p-3 sm:p-4 bg-green-50 border border-green-200 rounded-lg sm:rounded-xl flex flex-col sm:flex-row sm:items-center gap-3 text-left" role="status">
              <div className="flex items-start gap-2.5 flex-1 min-w-0">
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" className="w-5 h-5 mt-0.5 text-green-600 shrink-0" aria-hidden="true"><polyline points="20 6 9 17 4 12" /></svg>
                <p className="flex-1 min-w-0 text-sm sm:text-base text-green-800 font-medium leading-snug whitespace-normal break-words">
                  <span className="block">Your previously filled details and files have been restored.</span>
                  <span className="block mt-0.5 text-green-700">आपकी पहले भरी जानकारी और फ़ाइलें वापस आ गई हैं।</span>
                </p>
              </div>
              <button
                type="button"
                onClick={discardDraft}
                className="w-full sm:w-auto shrink-0 inline-flex items-center justify-center px-4 py-2 rounded-lg border border-red-200 bg-white text-sm font-bold text-red-600 hover:bg-red-50 transition-colors whitespace-nowrap"
              >
                Clear form / फॉर्म साफ़ करें
              </button>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4 sm:space-y-6">
            {service.subservices.length > 0 && (
              <div className="space-y-1 sm:space-y-2">
                <label className="block font-bold text-navy text-sm sm:text-base md:text-lg leading-snug whitespace-normal break-words">Select Sub-Service *</label>
            <SelectDropdown
              className="input-field"
              value={String(service.subservices.findIndex(ss => ss.name === selectedSubService?.name))}
              onChange={(value) => {
                const sub = service.subservices[parseInt(value)];
                setSelectedSubService(sub);
                // Reset form data when sub-service changes
                setFormData({});
                setFiles({});
                setFileStatus({});
                if (sub && sub.name) {
                  navigate(`/services/${service.id}/${slugify(sub.name)}`);
                }
              }}
              options={[
                { value: '-1', label: '-- Choose a sub-service --' },
                ...(service.subservices || []).map((ss, i) => ({ value: String(i), label: ss.name })),
              ]}
            />
            {selectedSubService && (
              <div className="flex items-center gap-2 sm:gap-3 mt-2 flex-wrap">
                <span className="text-primary font-bold text-lg sm:text-xl">₹{selectedSubService.charge}</span>
                {selectedSubService.originalCharge && selectedSubService.originalCharge > selectedSubService.charge && (
                  <>
                    <span className="text-xs sm:text-sm text-slate-400 line-through">₹{selectedSubService.originalCharge}</span>
                    <span className="bg-green-100 text-green-600 text-[10px] font-bold px-2 py-0.5 rounded-full whitespace-nowrap">
                      {Math.round(((selectedSubService.originalCharge - selectedSubService.charge) / selectedSubService.originalCharge) * 100)}% OFF
                    </span>
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {/* Sub-Service Image Display */}
        {selectedSubService && selectedSubService.image && (
          <div className="rounded-xl sm:rounded-2xl overflow-hidden border border-slate-200 shadow-md w-full">
            <div className={`flex items-center justify-center w-full bg-slate-100 ${
              selectedSubService.imageType === 'url' && selectedSubService.image
                ? 'aspect-video'
                : 'aspect-square'
            }`}>
              {selectedSubService.imageType === 'url' && selectedSubService.image ? (
                (selectedSubService.image || '').toLowerCase().endsWith('.mp4') ? (
                  <video src={secureUrl(selectedSubService.image)} className="w-full h-full object-contain" muted autoPlay loop />
                ) : (
                  <img src={secureUrl(selectedSubService.image)} alt={selectedSubService.name || 'Sub-service'} className="w-full h-full object-contain" />
                )
              ) : (
                <IconRenderer name={selectedSubService.image || 'file-text'} className="w-10 h-10 sm:w-14 sm:h-14 md:w-16 md:h-16 text-primary" />
              )}
            </div>
          </div>
        )}

        {(selectedSubService?.fields && selectedSubService.fields.length > 0 
          ? selectedSubService.fields 
          : service.fields).length > 0 ? (
          (selectedSubService?.fields && selectedSubService.fields.length > 0 
            ? selectedSubService.fields 
            : service.fields).map((field, i) => (
            <div key={i} className="space-y-1 sm:space-y-2 w-full">
              <label
                htmlFor={field.type === 'file' ? `file-${i}` : `field-${i}`}
                className="block font-bold text-navy text-sm sm:text-base md:text-lg leading-snug whitespace-normal break-words [overflow-wrap:anywhere]"
              >
                {field.label}{field.required !== false && <span className="text-red-500"> *</span>}
              </label>
              {field.type === 'file' ? (
                <div className="relative w-full">
                  <input 
                    type="file" 
                    aria-required={field.required !== false}
                    accept={field.accept}
                    multiple={field.multiple === true}
                    className="hidden" 
                    id={`file-${i}`}
                    onChange={e => handleFileChange(field.label, e.target.files, field.multiple === true, field.accept)}
                  />
                  <div className={field.multiple === true ? 'space-y-2' : ''}>
                    {(() => {
                      const selectedFiles = files[field.label] || [];
                      const hasFiles = selectedFiles.length > 0;
                      const status = fileStatus[field.label];
                      const state: 'empty' | 'selected' | 'uploading' | 'uploaded' | 'error' =
                        status?.state === 'error' ? 'error'
                        : !hasFiles ? 'empty'
                        : status?.state === 'uploaded' ? 'uploaded'
                        : status?.state === 'uploading' ? 'uploading'
                        : 'selected';
                      const boxClass =
                        state === 'error' ? 'border-solid border-red-400 bg-red-50'
                        : state === 'uploaded' || state === 'selected' ? 'border-solid border-green-500 bg-green-50'
                        : state === 'uploading' ? 'border-solid border-primary bg-primary/5'
                        : 'border-dashed border-slate-300 hover:border-primary hover:bg-primary/5';
                      const statusText =
                        state === 'uploaded' ? 'Uploaded Successfully / सफलतापूर्वक अपलोड हुआ'
                        : state === 'uploading' ? 'Uploading… / अपलोड हो रहा है…'
                        : state === 'error' ? 'Upload Failed / अपलोड विफल'
                        : field.multiple === true ? `${selectedFiles.length} File${selectedFiles.length > 1 ? 's' : ''} Selected / फ़ाइल चुनी गई`
                        : 'File Selected / फ़ाइल चुनी गई';
                      return (
                        <label
                          id={`file-drop-${i}`}
                          htmlFor={`file-${i}`}
                          aria-live="polite"
                          className={`w-full flex flex-col items-center justify-center gap-1.5 p-4 sm:p-5 md:p-6 border-2 rounded-lg sm:rounded-xl cursor-pointer transition-all min-w-0 ${boxClass}`}
                        >
                          {state === 'empty' ? (
                            <>
                              <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="#ff841b" className="w-6 h-6 sm:w-7 sm:h-7 shrink-0" aria-hidden="true">
                              <path d="M15.26 22.2503H8.73998C3.82998 22.2503 1.72998 20.1503 1.72998 15.2403V15.1103C1.72998 10.6703 3.47998 8.53027 7.39998 8.16027C7.79998 8.13027 8.17998 8.43027 8.21998 8.84027C8.25998 9.25027 7.95998 9.62027 7.53998 9.66027C4.39998 9.95027 3.22998 11.4303 3.22998 15.1203V15.2503C3.22998 19.3203 4.66998 20.7603 8.73998 20.7603H15.26C19.33 20.7603 20.77 19.3203 20.77 15.2503V15.1203C20.77 11.4103 19.58 9.93027 16.38 9.66027C15.97 9.62027 15.66 9.26027 15.7 8.85027C15.74 8.44027 16.09 8.13027 16.51 8.17027C20.49 8.51027 22.27 10.6603 22.27 15.1303V15.2603C22.27 20.1503 20.17 22.2503 15.26 22.2503Z" fill="#ff841b"/>
                              <path d="M12 15.7501C11.59 15.7501 11.25 15.4101 11.25 15.0001V3.62012C11.25 3.21012 11.59 2.87012 12 2.87012C12.41 2.87012 12.75 3.21012 12.75 3.62012V15.0001C12.75 15.4101 12.41 15.7501 12 15.7501Z" fill="#ff841b"/>
                              <path d="M15.3501 6.60043C15.1601 6.60043 14.9701 6.53043 14.8201 6.38043L12.0001 3.56043L9.18009 6.38043C8.89009 6.67043 8.41009 6.67043 8.12009 6.38043C7.83009 6.09043 7.83009 5.61043 8.12009 5.32043L11.4701 1.97043C11.7601 1.68043 12.2401 1.68043 12.5301 1.97043L15.8801 5.32043C16.1701 5.61043 16.1701 6.09043 15.8801 6.38043C15.7401 6.53043 15.5401 6.60043 15.3501 6.60043Z" fill="#ff841b"/>
                              </svg>
                              <span className="text-sm sm:text-base text-slate-600 font-medium text-center leading-snug whitespace-normal break-words max-w-full px-1">
                                {Object.prototype.hasOwnProperty.call(field, 'placeholder') && field.placeholder ? field.placeholder : 'Click to upload / अपलोड करें'}
                              </span>
                              <span className="text-xs sm:text-sm text-slate-500 text-center">Max 5 MB</span>
                            </>
                          ) : (
                            <>
                              <span className={`flex items-center justify-center w-9 h-9 sm:w-10 sm:h-10 rounded-full shrink-0 ${
                                state === 'error' ? 'bg-red-500' : state === 'uploading' ? 'bg-primary' : 'bg-green-500'
                              }`} aria-hidden="true">
                                {state === 'error' ? (
                                  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3" strokeLinecap="round" className="w-5 h-5"><line x1="12" y1="7" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" /></svg>
                                ) : state === 'uploading' ? (
                                  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3" strokeLinecap="round" className="w-5 h-5 animate-spin"><path d="M21 12a9 9 0 1 1-6.22-8.56" /></svg>
                                ) : (
                                  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" className="w-5 h-5"><polyline points="20 6 9 17 4 12" /></svg>
                                )}
                              </span>
                              <span className={`text-sm sm:text-base font-bold text-center leading-snug whitespace-normal break-words ${
                                state === 'error' ? 'text-red-600' : state === 'uploading' ? 'text-primary' : 'text-green-700'
                              }`}>
                                {state !== 'error' && state !== 'uploading' ? '✓ ' : ''}{statusText}
                              </span>
                              {field.multiple !== true && hasFiles && (
                                <span className="text-sm text-slate-700 text-center leading-snug break-all max-w-full px-1" title={selectedFiles[0].name}>
                                  {selectedFiles[0].name} <span className="text-slate-500 whitespace-nowrap">({formatFileSize(selectedFiles[0].size)})</span>
                                </span>
                              )}
                              {state === 'error' && status?.message && (
                                <span className="text-xs sm:text-sm text-red-600 text-center leading-snug whitespace-normal break-words max-w-full px-1">{status.message}</span>
                              )}
                              {state !== 'uploading' && (
                                <span className="text-xs sm:text-sm text-slate-500 underline underline-offset-2">
                                  {state === 'error' && !hasFiles ? 'Tap to choose another file' : field.multiple === true ? 'Tap to add more' : 'Tap to change file'}
                                </span>
                              )}
                            </>
                          )}
                        </label>
                      );
                    })()}
                    {field.multiple === true && files[field.label]?.length > 0 && (
                      <div className="space-y-1">
                        {files[field.label].map((file, fileIndex) => (
                          <div key={`${file.name}-${file.lastModified}-${fileIndex}`} className="flex items-start gap-2 p-2.5 bg-green-50 rounded-lg border border-green-200 text-sm text-slate-700 min-w-0">
                            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" className="w-4 h-4 mt-0.5 text-green-600 shrink-0" aria-hidden="true"><polyline points="20 6 9 17 4 12" /></svg>
                            <span className="flex-1 min-w-0 break-all leading-snug" title={file.name}>{file.name}</span>
                            <span className="shrink-0 text-xs text-slate-500 mt-0.5">{formatFileSize(file.size)}</span>
                            <button
                              type="button"
                              onClick={() => removeFile(field.label, fileIndex, `file-${i}`)}
                              className="text-red-500 hover:text-red-700 font-bold shrink-0 px-1"
                              aria-label={`Remove ${file.name}`}
                            >
                              X
                            </button>
                          </div>
                        ))}
                        {field.multiple === true && <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => document.getElementById(`file-${i}`)?.click()}
                            className="text-primary font-bold hover:underline text-sm"
                          >
                            Add More Files
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setFiles(prev => {
                                const next = { ...prev };
                                delete next[field.label];
                                return next;
                              });
                              clearFileStatus(field.label);
                              const input = document.getElementById(`file-${i}`) as HTMLInputElement | null;
                              if (input) input.value = '';
                            }}
                            className="text-slate-500 font-bold hover:underline text-sm"
                          >
                            Clear All
                          </button>
                        </div>}
                      </div>
                    )}
                  </div>
                </div>
              ) : field.type === 'textarea' ? (
                <textarea 
                  id={`field-${i}`}
                  required={field.required !== false}
                  value={formData[field.label] ?? ''}
                  placeholder={Object.prototype.hasOwnProperty.call(field, 'placeholder') ? field.placeholder : `Enter ${field.label.toLowerCase()}`}
                  className="input-field min-h-[90px] sm:min-h-[100px] md:min-h-[110px] text-sm sm:text-base placeholder:text-sm sm:placeholder:text-base placeholder:text-slate-400 resize-vertical w-full"
                  onChange={e => handleInputChange(field.label, e.target.value)}
                />
              ) : field.type === 'multiselect' ? (
                <div className="space-y-2" role="group" aria-label={field.label}>
                  {(field.options || []).map((opt, idx) => {
                    const fieldKey = field.name || field.label;
                    const selectedValues = Array.isArray(formData[fieldKey]) ? formData[fieldKey] : [];
                    const optionId = `multiselect-${i}-${idx}`;

                    return (
                      <label
                        key={`${opt}-${idx}`}
                        htmlFor={optionId}
                        className="flex items-center gap-3 w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-white cursor-pointer hover:border-primary hover:bg-primary/5 transition-all"
                      >
                        <input
                          id={optionId}
                          type="checkbox"
                          checked={selectedValues.includes(opt)}
                          onChange={e => {
                            setFormData(prev => {
                              const currentValues = Array.isArray(prev[fieldKey]) ? prev[fieldKey] : [];
                              const nextValues = e.target.checked
                                ? [...currentValues, opt]
                                : currentValues.filter(value => value !== opt);
                              return { ...prev, [fieldKey]: nextValues };
                            });
                          }}
                          className="h-4 w-4 shrink-0 accent-primary"
                        />
                        <span className="text-sm sm:text-base text-navy font-medium whitespace-normal break-words min-w-0">{opt}</span>
                      </label>
                    );
                  })}
                </div>
              ) : field.type === 'select' ? (
                <SelectDropdown
                  ariaLabel={field.label}
                  className="input-field text-sm sm:text-base w-full"
                  value={formData[field.name || field.label] || ''}
                  onChange={value => handleInputChange(field.name || field.label, value)}
                  options={[
                    { value: '', label: Object.prototype.hasOwnProperty.call(field, 'placeholder') ? field.placeholder as string : `Select ${field.label}` },
                    ...(field.options || []).map(opt => ({ value: opt, label: opt })),
                  ]}
                />
              ) : (
                <input 
                  id={`field-${i}`}
                  type={field.type === 'phone' ? 'tel' : field.type} 
                  required={field.required !== false}
                  value={formData[field.label] ?? ''}
                  placeholder={Object.prototype.hasOwnProperty.call(field, 'placeholder') ? field.placeholder : `Enter ${field.label.toLowerCase()}`}
                  className="input-field text-sm sm:text-base placeholder:text-sm sm:placeholder:text-base placeholder:text-slate-400 w-full"
                  onChange={e => handleInputChange(field.label, e.target.value)}
                />
              )}
              {field.help_text !== undefined && (
                <p className="text-sm text-slate-600 leading-relaxed whitespace-normal break-words">{field.help_text}</p>
              )}
            </div>
          ))
        ) : (
          <div className="p-4 sm:p-6 md:p-8 bg-slate-50 rounded-lg sm:rounded-xl md:rounded-2xl border border-dashed border-slate-200 text-center w-full overflow-hidden">
            <p className="text-[10px] sm:text-xs md:text-sm text-slate-500">No additional details required.</p>
          </div>
        )}

        {/* Statutory Privacy Notice & Declaration */}
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3 mt-4">
          <div className="flex items-start gap-2.5">
            <span className="text-base text-primary">🛡️</span>
            <div>
              <h4 className="text-xs sm:text-sm font-bold text-navy">Data Privacy & Service Declaration</h4>
              <p className="text-[11px] sm:text-xs text-slate-600 leading-relaxed mt-1">
                We collect your submitted details and uploaded documents solely to prepare, verify, and submit your requested application to the relevant government or institutional portals on your behalf. We do not sell or monetize personal information.
              </p>
            </div>
          </div>

          <label className="flex items-start gap-3 cursor-pointer pt-2 border-t border-slate-200">
            <input
              type="checkbox"
              checked={declarationChecked}
              onChange={e => setDeclarationChecked(e.target.checked)}
              className="mt-0.5 w-4 h-4 rounded text-primary focus:ring-primary/20 accent-primary shrink-0"
              required
            />
            <span className="text-[11px] sm:text-xs text-slate-700 leading-normal">
              I certify that all details and documents provided are authentic and truthful. I have read and agree to the{' '}
              <Link to="/legal/terms" target="_blank" className="text-primary font-semibold underline">Terms of Service</Link>,{' '}
              <Link to="/legal/privacy" target="_blank" className="text-primary font-semibold underline">Privacy Policy</Link>, and{' '}
              <Link to="/legal/refund" target="_blank" className="text-primary font-semibold underline">Refund Policy</Link>. If the applicant is a minor (under 18), I confirm this application is submitted with parental/guardian authorization.
            </span>
          </label>
        </div>

        <div className="space-y-2 mt-4">
          <button 
            type="submit" 
            disabled={!isAuthenticated || loading || paymentProcessing}
            aria-disabled={!isAuthenticated || loading || paymentProcessing}
            data-testid="apply-submit-btn"
            className={`btn-primary w-full py-2.5 sm:py-3 md:py-4 text-xs sm:text-sm md:text-base relative overflow-hidden ${
              !isAuthenticated ? 'opacity-60 cursor-not-allowed' : ''
            }`}
          >
            {loading ? (
              <div className="flex flex-col items-center justify-center">
                <span className="flex items-center gap-2">
                  <div className="w-3 h-3 sm:w-4 sm:h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  <span className="text-xs sm:text-sm">
                    {uploadProgress.total > 0 ? `Uploading (${uploadProgress.current}/${uploadProgress.total})...` : 'Submitting...'}
                  </span>
                </span>
                {uploadProgress.total > 0 && (
                  <div className="absolute bottom-0 left-0 h-1 bg-white/30 transition-all duration-300" style={{ width: `${(uploadProgress.current / uploadProgress.total) * 100}%` }} />
                )}
              </div>
            ) : !isAuthenticated ? (
              <span className="flex items-center justify-center gap-2">
                <IconRenderer name="lock" className="w-4 h-4 shrink-0" />
                <span>{selectedSubService && paymentFlow.charge > 0 ? 'Login Required to Pay & Submit' : 'Login Required to Submit'}</span>
              </span>
            ) : !selectedSubService ? (
              'Submit Application'
            ) : paymentFlow.mode === 'select' ? (
              'Continue & Choose Payment Method'
            ) : paymentFlow.defaultMethod === 'razorpay' ? (
              `Proceed to Pay ${formatRupees(paymentFlow.charge)}`
            ) : paymentFlow.defaultMethod === 'pay_after_work' ? (
              'Submit Application (Pay After Work)'
            ) : (
              'Submit Application'
            )}
          </button>

          {!isAuthenticated && !authLoading && !userDisabled && (
            <p className="text-center text-[11px] sm:text-xs text-slate-500">
              Please{' '}
              <button
                type="button"
                onClick={() => onLoginClick?.()}
                className="text-primary font-bold underline hover:text-primary-dark"
              >
                login to your account
              </button>{' '}
              to unlock submission and payment. Your filled details remain saved.
            </p>
          )}
        </div>
        </form>
        </div>
      </div>

      {subserviceFaqs.length > 0 && selectedSubService && (
        <section className="max-w-2xl mx-auto w-full bg-white rounded-2xl sm:rounded-3xl shadow-sm border border-slate-100 p-4 sm:p-8 mb-8" aria-labelledby="subservice-faq-heading">
          <h2 id="subservice-faq-heading" className="text-lg sm:text-xl font-bold text-navy mb-1">
            {selectedSubService.name}: FAQs
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 mb-4">अक्सर पूछे जाने वाले सवाल</p>
          <div className="divide-y divide-slate-100">
            {subserviceFaqs.map(faq => (
              <details key={faq.question} className="group py-3">
                <summary className="cursor-pointer list-none flex items-start justify-between gap-3 text-sm sm:text-base font-semibold text-navy">
                  <span>{faq.question}</span>
                  <span className="text-primary shrink-0 transition-transform group-open:rotate-45" aria-hidden="true">+</span>
                </summary>
                <p className="mt-2 text-xs sm:text-sm leading-relaxed text-slate-600">{faq.answer}</p>
              </details>
            ))}
          </div>
        </section>
      )}

      <PaymentMethodSelector
        isOpen={isPaymentSelectorOpen}
        serviceName={service.name}
        subserviceName={selectedSubService?.name}
        charge={paymentFlow.charge}
        methods={preparedSubmissionRef.current?.methods || paymentFlow.methods}
        selectedMethod={selectedPaymentMethod}
        onSelectMethod={(method) => {
          setSelectedPaymentMethod(method);
          setPaymentSelectorError(null);
        }}
        onConfirm={handleConfirmSelectedPaymentMethod}
        onClose={() => {
          if (loading || paymentProcessing) return;
          setIsPaymentSelectorOpen(false);
          setPaymentSelectorError(null);
        }}
        submitting={loading}
        error={paymentSelectorError}
      />
    </div>
  );
}
