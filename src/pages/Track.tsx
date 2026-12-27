import { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate, useSearchParams, Link } from 'react-router-dom';
import { Application, PaymentGateway, UserProfile, Order, OrderItem } from '../types';
import { IconRenderer } from '../components/Icons';
import { SelectDropdown } from '../components/SelectDropdown';
import { SEO } from '../components/SEO';
import { showToast } from '../components/Toast';
import { utils, writeFile } from 'xlsx';
import { OrderDetailModal } from '../components/OrderDetailModal';
import { getStoredGuestOrders, StoredGuestOrderRef } from '../services/guestCheckoutService';
import { isAdminUser } from '../utils/permissions';
import { getDigitalFileTypeHint } from '../server/digitalFilePolicy';
import {
  startExistingApplicationOnlinePayment,
  recoverPendingApplicationPaymentIfAny,
} from '../services/applicationPaymentService';
import {
  formatPaymentMethodLabel,
  formatPaymentStatusLabel,
  formatRupees,
  isApplicationPayableOnline,
  normalizeApplicationPaymentStatus,
} from '../utils/applicationPaymentRules';

interface TrackProps {
  applications: Application[];
  orders?: Order[];
  user: UserProfile | null;
  gateways: PaymentGateway[];
  onViewDetails: (app: Application) => void;
  onUpdateApp: (id: string, data: Partial<Application>) => Promise<void>;
  onApplicationUpdated?: (app: Application) => void;
  ordersLoading?: boolean;
  ordersError?: Error | null;
  onRetryOrders?: () => void;
  applicationsLoading?: boolean;
  applicationsError?: Error | null;
  guestOnly?: boolean;
}

function getOrderItems(order: Order): OrderItem[] {
  return Array.isArray(order.items) ? order.items : (Object.values(order.items || {}) as OrderItem[]);
}

export function Track({
  applications,
  orders = [],
  user,
  gateways,
  onViewDetails,
  onUpdateApp,
  onApplicationUpdated,
  ordersLoading = false,
  ordersError = null,
  onRetryOrders,
  applicationsLoading = false,
  applicationsError = null,
  guestOnly = false
}: TrackProps) {
  const { applicationId } = useParams<{ applicationId: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const [search, setSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [filterType, setFilterType] = useState<'all' | 'applications' | 'orders'>('all');
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [isOrderDetailModalOpen, setIsOrderDetailModalOpen] = useState(false);
  const [payingAppId, setPayingAppId] = useState<string | null>(null);
  const [verifyingAppId, setVerifyingAppId] = useState<string | null>(null);
  const [localUpdatedApps, setLocalUpdatedApps] = useState<Record<string, Application>>({});

  // Guest Order Tracking state
  const [guestOrderId, setGuestOrderId] = useState(() => searchParams.get('orderId') || '');
  const [guestVerifier, setGuestVerifier] = useState(
    () => searchParams.get('token') || searchParams.get('email') || searchParams.get('phone') || ''
  );
  const [guestLookupLoading, setGuestLookupLoading] = useState(false);
  const [guestLookupError, setGuestLookupError] = useState<string | null>(null);
  const [guestTrackedOrder, setGuestTrackedOrder] = useState<Order | null>(null);
  const [storedGuestOrders, setStoredGuestOrders] = useState<StoredGuestOrderRef[]>([]);

  useEffect(() => {
    setStoredGuestOrders(getStoredGuestOrders());
  }, []);

  const performGuestLookup = useCallback(async (orderIdVal: string, verifierVal: string) => {
    const cleanOrderId = orderIdVal.trim();
    const cleanVerifier = verifierVal.trim();

    if (!cleanOrderId) {
      setGuestLookupError('Please enter your Order ID.');
      return;
    }
    if (!cleanVerifier) {
      setGuestLookupError('Please enter your email, 10-digit mobile number, or tracking token.');
      return;
    }

    const payload: Record<string, string> = { orderId: cleanOrderId };
    const digitsOnly = cleanVerifier.replace(/\D/g, '');
    if (cleanVerifier.includes('@')) {
      payload.email = cleanVerifier.toLowerCase();
    } else if (/^(?:\+?91|0)?\d{10}$/.test(digitsOnly) && digitsOnly.length >= 10) {
      payload.phone = digitsOnly.slice(-10);
    } else {
      payload.token = cleanVerifier;
    }

    setGuestLookupLoading(true);
    setGuestLookupError(null);
    try {
      const resp = await fetch('/api/store/orders/guest-track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.success || !data.order) {
        setGuestTrackedOrder(null);
        setGuestLookupError(data.error || 'Could not find a matching order.');
        return;
      }
      setGuestTrackedOrder(data.order as Order);
    } catch {
      setGuestLookupError('Network error while checking order status. Please try again.');
    } finally {
      setGuestLookupLoading(false);
    }
  }, []);

  // Auto-lookup if query parameters provide orderId + verifier
  useEffect(() => {
    const qpOrderId = searchParams.get('orderId');
    const qpVerifier = searchParams.get('token') || searchParams.get('email') || searchParams.get('phone');
    if (qpOrderId && qpVerifier) {
      setGuestOrderId(qpOrderId);
      setGuestVerifier(qpVerifier);
      performGuestLookup(qpOrderId, qpVerifier);
    }
  }, [searchParams, performGuestLookup]);

  // Recover any interrupted Pay After Work / online application payment on mount
  useEffect(() => {
    if (!user || guestOnly) return;
    let cancelled = false;
    (async () => {
      const rec = await recoverPendingApplicationPaymentIfAny();
      if (!cancelled && rec.recovered && rec.application) {
        setLocalUpdatedApps(prev => ({ ...prev, [rec.application!.id]: rec.application! }));
        onApplicationUpdated?.(rec.application);
        showToast(
          rec.transactionRef
            ? `Payment confirmed. Ref: ${rec.transactionRef}`
            : 'Your application payment has been confirmed',
          'success'
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.uid, guestOnly]);

  const effectiveApplications = applications.map(app => {
    const local = localUpdatedApps[app.id];
    if (!local) return app;
    // Prefer whichever record has the newer completed/refunded state
    if (normalizeApplicationPaymentStatus(app) === 'completed') return app;
    return { ...app, ...local };
  });

  useEffect(() => {
    if (applicationId && effectiveApplications.length > 0) {
      const app = effectiveApplications.find(a => a.id === applicationId);
      if (app) {
        onViewDetails(app);
      }
    }
  }, [applicationId, applications]);

  // Accept canonical uid, legacy userId, email-linked orders, and admin-scoped view
  const userOrders = isAdminUser(user)
    ? orders
    : orders.filter(o =>
        !user?.uid ||
        o.uid === user.uid ||
        o.userId === user.uid ||
        (user.email && o.email?.toLowerCase().trim() === user.email.toLowerCase().trim())
      );

  const filteredApps = effectiveApplications.filter(app => {
    const matchesSearch =
      (app.id || '').toLowerCase().includes(search.toLowerCase()) ||
      (app.serviceName || '').toLowerCase().includes(search.toLowerCase()) ||
      ((app.subserviceName && app.subserviceName.toLowerCase()) || '').includes(search.toLowerCase());

    const matchesFilter = filterStatus === 'all' || app.status === filterStatus || normalizeApplicationPaymentStatus(app) === filterStatus;
    const matchesType = filterType === 'all' || filterType === 'applications';

    return matchesSearch && matchesFilter && matchesType;
  });

  const filteredOrders = userOrders.filter(order => {
    const items = getOrderItems(order);
    const matchesSearch =
      (order.id || '').toLowerCase().includes(search.toLowerCase()) ||
      ((order.deliveryAddress?.name || '')).toLowerCase().includes(search.toLowerCase()) ||
      items.some(item => (item?.productName || '').toLowerCase().includes(search.toLowerCase()));

    const matchesFilter = filterStatus === 'all' || order.orderStatus === filterStatus || order.paymentStatus === filterStatus;
    const matchesType = filterType === 'all' || filterType === 'orders';

    return matchesSearch && matchesFilter && matchesType;
  });

  const exportToExcel = () => {
    const data = [
      ...filteredApps.map(app => ({
        RecordType: 'Application',
        ID: app.id,
        Name: app.serviceName + (app.subserviceName ? ` (${app.subserviceName})` : ''),
        Amount: app.charge || 0,
        Status: app.status,
        PaymentStatus: app.paymentStatus || 'N/A',
        Date: new Date(app.date).toLocaleString()
      })),
      ...filteredOrders.map(ord => {
        const items = getOrderItems(ord);
        return {
          RecordType: 'Product Order',
          ID: ord.id,
          Name: items[0]?.productName || 'Store Order',
          Amount: ord.total,
          Status: ord.orderStatus,
          PaymentStatus: ord.paymentStatus,
          Date: new Date(ord.createdAt).toLocaleString()
        };
      })
    ];
    const ws = utils.json_to_sheet(data);
    const wb = utils.book_new();
    utils.book_append_sheet(wb, ws, 'MyApplicationsAndOrders');
    writeFile(wb, `IndiaCyberCafe_Records_${Date.now()}.xlsx`);
    showToast('Export successful');
  };

  const handlePay = async (app: Application) => {
    if (payingAppId || verifyingAppId) return;
    if (!isApplicationPayableOnline(app)) {
      showToast('This application is not eligible for online payment.', 'info');
      return;
    }

    await startExistingApplicationOnlinePayment({
      app,
      user,
      gateways,
      onStateChange: (state) => {
        if (state === 'idle') {
          setPayingAppId(null);
          setVerifyingAppId(null);
        } else if (state === 'verifying') {
          setPayingAppId(app.id);
          setVerifyingAppId(app.id);
        } else {
          setPayingAppId(app.id);
          setVerifyingAppId(null);
        }
      },
      onSuccess: ({ application: updatedApp, transactionRef, alreadyPaid }) => {
        setLocalUpdatedApps(prev => ({ ...prev, [updatedApp.id]: updatedApp }));
        onApplicationUpdated?.(updatedApp);
        if (alreadyPaid) {
          showToast(
            transactionRef
              ? `Payment already confirmed (Ref: ${transactionRef}).`
              : 'Payment for this application is already confirmed.',
            'info'
          );
        } else {
          showToast(
            transactionRef
              ? `Payment Successful. Transaction Ref: ${transactionRef}`
              : 'Payment Successful',
            'success'
          );
        }
      },
      onCancel: (msg) => {
        showToast(msg || 'Payment was cancelled. You can try again anytime.', 'info');
      },
      onError: (err) => {
        console.error('Track payment error:', err);
        showToast(err, 'error', 'Unable to complete payment. Please try again.');
      },
    });
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'processing': return 'bg-orange-500';
      case 'clarification': return 'bg-blue-500';
      case 'completed': return 'bg-green-500';
      case 'rejected': return 'bg-red-500';
      default: return 'bg-slate-500';
    }
  };

  const getPaymentBadgeClass = (app: Application) => {
    const status = normalizeApplicationPaymentStatus(app);
    switch (status) {
      case 'completed': return 'bg-green-600 text-white';
      case 'failed': return 'bg-red-600 text-white';
      case 'refunded': return 'bg-slate-600 text-white';
      default: return 'bg-amber-500 text-white';
    }
  };

  const guestTrackerCard = (
    <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 sm:p-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-xl sm:text-2xl font-bold text-navy flex items-center gap-2">
            <IconRenderer name="truck" className="w-6 h-6 text-navy" />
            Track Order by Order ID
          </h3>
          <p className="text-slate-500 text-xs sm:text-sm mt-1">
            Placed an order as a guest or looking up a specific Store Order? Verify with your email, 10-digit mobile number, or tracking token.
          </p>
        </div>
        {!user && (
          <Link
            to="/login?redirect=/track"
            className="shrink-0 inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-navy text-white text-xs sm:text-sm font-bold hover:bg-navy-light transition-colors"
          >
            Sign In for Full History
          </Link>
        )}
      </div>

      {/* Quick chips for recent guest orders in browser */}
      {storedGuestOrders.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-bold text-slate-500">Recent Guest Orders on This Device</p>
          <div className="flex flex-wrap gap-2">
            {storedGuestOrders.slice(0, 5).map(item => (
              <button
                key={item.orderId}
                type="button"
                onClick={() => {
                  const verifier = item.token || item.email || item.phone || '';
                  setGuestOrderId(item.orderId);
                  setGuestVerifier(verifier);
                  performGuestLookup(item.orderId, verifier);
                }}
                className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-primary/10 text-navy text-xs font-mono font-semibold border border-slate-200 transition-colors"
              >
                {item.orderId}
              </button>
            ))}
          </div>
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          performGuestLookup(guestOrderId, guestVerifier);
        }}
        className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4"
      >
        <div>
          <label className="block text-xs font-bold text-slate-600 mb-1.5">Order ID</label>
          <input
            type="text"
            placeholder="e.g. ICC/STORE-13112026-..."
            value={guestOrderId}
            onChange={(e) => setGuestOrderId(e.target.value)}
            className="w-full px-4 py-2.5 rounded-xl border border-slate-200 focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none text-sm font-mono"
          />
        </div>
        <div>
          <label className="block text-xs font-bold text-slate-600 mb-1.5">Email or 10-digit Mobile</label>
          <input
            type="text"
            placeholder="Registered Email or 10-digit Mobile"
            value={guestVerifier}
            onChange={(e) => setGuestVerifier(e.target.value)}
            className="w-full px-4 py-2.5 rounded-xl border border-slate-200 focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none text-sm"
          />
        </div>
        <div className="flex items-end">
          <button
            type="submit"
            disabled={guestLookupLoading}
            className="w-full btn-primary py-2.5 px-5 font-bold text-sm disabled:opacity-60"
          >
            {guestLookupLoading ? 'Checking...' : 'Check Order Status'}
          </button>
        </div>
      </form>

      {guestLookupError && (
        <div className="bg-red-50 border border-red-200 text-red-700 text-xs sm:text-sm rounded-xl p-3.5 font-medium">
          {guestLookupError}
        </div>
      )}

      {guestTrackedOrder && (
        <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-4">
            <div>
              <p className="text-xs font-mono font-bold text-green-700">{guestTrackedOrder.id}</p>
              <h4 className="text-lg font-bold text-navy">
                {getOrderItems(guestTrackedOrder)[0]?.productName || 'Store Order'}
              </h4>
              <p className="text-xs text-slate-500">
                Placed on {new Date(guestTrackedOrder.createdAt).toLocaleString()}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className={`badge ${
                guestTrackedOrder.orderStatus === 'delivered' ? 'bg-green-500' :
                guestTrackedOrder.orderStatus === 'shipped' ? 'bg-blue-500' :
                guestTrackedOrder.orderStatus === 'processing' ? 'bg-orange-500' :
                guestTrackedOrder.orderStatus === 'cancelled' ? 'bg-red-500' :
                'bg-slate-500'
              }`}>
                Order: {guestTrackedOrder.orderStatus}
              </span>
              <span className={`badge ${
                guestTrackedOrder.paymentStatus === 'completed' ? 'bg-green-500' :
                guestTrackedOrder.paymentStatus === 'pending' ? 'bg-yellow-500' :
                'bg-red-500'
              }`}>
                Payment: {guestTrackedOrder.paymentStatus}
              </span>
            </div>
          </div>

          {guestTrackedOrder.paymentStatus === 'completed' &&
            Array.isArray(guestTrackedOrder.digitalDownloads) &&
            guestTrackedOrder.digitalDownloads.length > 0 && (
              <div className="rounded-xl border border-green-200 bg-green-50 p-4 space-y-3">
                <p className="text-sm font-bold text-green-900 flex items-center gap-2">
                  <IconRenderer name="download" className="w-4 h-4 text-green-700" />
                  Your Digital Downloads
                </p>
                {guestTrackedOrder.digitalDownloads.map((group, groupIndex) => (
                  <div key={`${group.productName}-${groupIndex}`} className="space-y-2">
                    <p className="text-sm font-medium text-ink-muted">{group.productName}</p>
                    {group.resources.map((resource, resourceIndex) => {
                      const fileHint = getDigitalFileTypeHint(resource.fileName);
                      return (
                      <div
                        key={`${resource.fileName}-${resourceIndex}`}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-lg bg-white border border-green-200 p-3"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className={`inline-flex items-center px-2 py-0.5 rounded-md border text-xs font-bold uppercase shrink-0 ${fileHint.badgeClass}`}>
                              {fileHint.badge}
                            </span>
                            <p className="text-xs sm:text-sm font-semibold text-slate-800 break-all">{resource.fileName}</p>
                          </div>
                          {resource.expiresAt && (
                            <p className="text-xs text-slate-500">
                              Available until {new Date(resource.expiresAt).toLocaleString('en-IN')}
                            </p>
                          )}
                        </div>
                        <Link
                          to={(() => {
                            const match = String(resource.downloadUrl || '').match(/\/(?:api\/store\/downloads|store\/download)\/([A-Za-z0-9_-]{40,60})/);
                            return match ? `/store/download/${encodeURIComponent(match[1])}` : '/track';
                          })()}
                          className="inline-flex items-center justify-center gap-2 rounded-lg bg-green-600 hover:bg-green-700 text-white font-bold px-4 py-2 text-xs sm:text-sm shrink-0"
                        >
                          <IconRenderer name="download" className="w-4 h-4" />
                          {resource.label || 'Download Now'}
                        </Link>
                      </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs sm:text-sm text-slate-600 space-y-0.5">
              <p><span className="font-semibold text-navy">Total:</span> ₹{guestTrackedOrder.total}</p>
              <p><span className="font-semibold text-navy">Payment Method:</span> {guestTrackedOrder.paymentMethod === 'cash' ? 'Cash on Delivery (COD)' : 'Online (Razorpay)'}</p>
            </div>
            <button
              type="button"
              onClick={() => {
                setSelectedOrder(guestTrackedOrder);
                setIsOrderDetailModalOpen(true);
              }}
              className="btn-primary py-2 px-5 text-xs sm:text-sm"
            >
              View Full Details & Updates
            </button>
          </div>
        </div>
      )}
    </div>
  );

  // Guest-only route (/track-order) or unauthenticated visitor on /track
  if (guestOnly || !user) {
    return (
      <div className="space-y-6 sm:space-y-8">
        <SEO noindex
          title="Track Guest Order - India Cyber Cafe"
          description="Track your India Cyber Cafe store product order using your Order ID and email, phone number, or tracking token."
          url="https://b.indiacybercafe.com/track-order"
          keywords="Track Order, Guest Order Status, Store Order Tracking, India Cyber Cafe"
          ogType="website"
        />

        <div className="text-center sm:text-left space-y-1">
          <h1 className="text-[32px] leading-10 font-bold text-navy">Track your order</h1>
          <p className="text-slate-500 text-sm sm:text-base">
            Enter your Order ID and registered email or mobile number to view live order & payment status.
          </p>
        </div>

        {guestTrackerCard}

        {isOrderDetailModalOpen && selectedOrder && (
          <OrderDetailModal
            order={selectedOrder}
            onClose={() => { setIsOrderDetailModalOpen(false); setSelectedOrder(null); }}
            currentUser={user}
          />
        )}
      </div>
    );
  }

  const isLoadingAny = ordersLoading || applicationsLoading;
  const hasLoadError = Boolean(ordersError || applicationsError);
  const totalUserRecords = applications.length + userOrders.length;

  return (
    <div className="space-y-6 sm:space-y-8">
      <SEO noindex
        title="Track Applications & Orders - India Cyber Cafe"
        description="Track the status of your government service applications and product orders in real-time. Monitor your submissions with instant updates."
        url="https://b.indiacybercafe.com/track"
        keywords="Track Application, Order Status, Application Number, Order Tracking, Digital Services"
        ogType="website"
      />

      <div className="flex flex-col sm:flex-row justify-between items-center gap-4">
        <div className="text-center sm:text-left space-y-1">
          <h1 className="text-[32px] leading-10 font-bold text-navy">My applications and orders</h1>
          <p className="text-slate-500 text-sm sm:text-base">Track the status of your submissions and product orders</p>
        </div>
        {/* Records auto-refresh; manual Refresh / Export are admin-only tools */}
        {isAdminUser(user) && (
        <div className="flex w-full sm:w-auto gap-2 sm:gap-3">
          {onRetryOrders && (
            <button
              type="button"
              onClick={onRetryOrders}
              disabled={ordersLoading}
              className="flex-1 sm:flex-none bg-white border border-slate-200 text-navy px-4 py-2.5 sm:py-3 rounded-xl font-bold flex items-center justify-center gap-2 hover:bg-slate-50 transition shadow-sm text-sm"
            >
              <IconRenderer name="rotate-right" className={`w-4 h-4 ${ordersLoading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          )}
          <button
            onClick={exportToExcel}
            className="flex-1 sm:flex-none bg-green-600 text-white px-5 py-2.5 sm:px-6 sm:py-3 rounded-xl font-bold flex items-center justify-center gap-2 hover:bg-green-700 transition shadow-lg text-sm sm:text-base"
          >
            <IconRenderer name="excel" className="w-4 h-4 sm:w-5 sm:h-5" />
            Export Excel
          </button>
        </div>
        )}
      </div>

      {/* Search and Filter Bar */}
      <div className="flex flex-col lg:flex-row gap-3 sm:gap-4 bg-white p-3 sm:p-4 rounded-2xl shadow-sm border border-slate-100">
        <div className="relative flex-1">
          <IconRenderer name="magnifying-glass" className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            placeholder="Search ID, Service, or Product..."
            className="w-full pl-11 pr-4 py-2.5 sm:py-3 rounded-xl border border-slate-200 focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none transition text-sm sm:text-base"
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
        </div>
        <div className="flex gap-2 sm:gap-4">
          <div className="relative flex-1 sm:w-48">
            <SelectDropdown
              className="w-full px-4 py-2.5 sm:py-3 rounded-xl border border-slate-200 focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none transition appearance-none bg-white text-sm sm:text-base"
              leadingIcon="filter"
              value={filterType}
              onChange={value => setFilterType(value as 'all' | 'applications' | 'orders')}
              options={[
                { value: 'all', label: 'All Items' },
                { value: 'applications', label: 'Applications' },
                { value: 'orders', label: 'Orders' },
              ]}
            />
          </div>
          <div className="relative flex-1 sm:w-48">
            <SelectDropdown
              className="w-full px-4 py-2.5 sm:py-3 rounded-xl border border-slate-200 focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none transition appearance-none bg-white text-sm sm:text-base"
              leadingIcon="filter"
              value={filterStatus}
              onChange={setFilterStatus}
              options={[
                { value: 'all', label: 'All Status' },
                { value: 'processing', label: 'Processing' },
                { value: 'clarification', label: 'Clarification' },
                { value: 'completed', label: 'Completed' },
                { value: 'rejected', label: 'Rejected' },
                { value: 'pending', label: 'Pending' },
                { value: 'shipped', label: 'Shipped' },
                { value: 'delivered', label: 'Delivered' },
                { value: 'cancelled', label: 'Cancelled' },
              ]}
            />
          </div>
        </div>
      </div>

      {/* Loading Indicator */}
      {isLoadingAny && (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 flex items-center justify-center gap-3 text-slate-600 text-sm font-semibold shadow-sm">
          <IconRenderer name="spinner" className="w-5 h-5 animate-spin text-navy" />
          Loading your latest applications and store orders...
        </div>
      )}

      {/* Error State with Retry */}
      {hasLoadError && (
        <div className="bg-red-50 border border-red-200 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-sm text-red-800">
            <p className="font-bold">Some records could not be loaded completely.</p>
            <p className="text-xs mt-0.5">{ordersError?.message || applicationsError?.message || 'Please check your connection and try again.'}</p>
          </div>
          {onRetryOrders && (
            <button
              type="button"
              onClick={onRetryOrders}
              className="px-4 py-2 rounded-xl bg-red-600 text-white text-xs sm:text-sm font-bold hover:bg-red-700 transition-colors shrink-0"
            >
              Retry Loading
            </button>
          )}
        </div>
      )}

      <div className="bg-white rounded-2xl border border-line overflow-hidden">
        {/* Show Applications Table */}
        {(filterType === 'all' || filterType === 'applications') && (
          <>
            {filteredApps.length > 0 && (
              <div className="overflow-x-auto hidden sm:block">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-surface-muted text-ink-muted text-sm border-b border-line">
                      <th className="px-4 py-3 font-semibold">Application</th>
                      <th className="px-4 py-3 font-semibold">Service</th>
                      <th className="px-4 py-3 font-semibold">Status</th>
                      <th className="px-4 py-3 font-semibold">Payment</th>
                      <th className="px-4 py-3 font-semibold">Date</th>
                      <th className="px-4 py-3 font-semibold">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredApps.map(app => {
                      const payable = isApplicationPayableOnline(app);
                      const isThisPaying = payingAppId === app.id;
                      const txRef = app.transactionRef || app.razorpayPaymentId;
                      return (
                        <tr key={app.id} className="hover:bg-slate-50 transition-colors">
                          <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-600">{app.id}</td>
                          <td className="px-4 py-3">
                            <div className="font-bold text-navy">{app.serviceName}</div>
                            {app.subserviceName && <div className="text-xs text-slate-400">{app.subserviceName}</div>}
                          </td>
                          <td className="px-4 py-3">
                            <span className={`badge ${getStatusBadge(app.status)}`}>
                              {app.status}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            <div className="space-y-1">
                              <div className="flex items-center gap-2">
                                <span className="font-bold text-navy text-sm">{formatRupees(app.charge)}</span>
                                <span className={`badge ${getPaymentBadgeClass(app)}`}>
                                  {formatPaymentStatusLabel(app)}
                                </span>
                              </div>
                              <div className="text-xs text-slate-500">
                                {formatPaymentMethodLabel(app.paymentMethod)}
                              </div>
                              {txRef && (
                                <div className="text-xs font-mono text-green-700 truncate max-w-[170px]" title={txRef}>
                                  Ref: {txRef}
                                </div>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-slate-500 text-sm whitespace-nowrap">
                            {new Date(app.date).toLocaleDateString()}
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap items-center gap-2">
                              {payable && (
                                <button
                                  type="button"
                                  disabled={Boolean(payingAppId)}
                                  data-testid={`track-pay-now-${app.id}`}
                                  onClick={() => handlePay(app)}
                                  className="bg-green-600 text-white py-2 px-4 text-sm rounded-lg font-bold hover:bg-green-700 transition flex items-center gap-2 shadow-sm disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap"
                                >
                                  {isThisPaying ? (
                                    <>
                                      <span className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                                      <span>Processing...</span>
                                    </>
                                  ) : (
                                    <>
                                      <IconRenderer name="credit-card" className="w-4 h-4" />
                                      <span>Pay Now — {formatRupees(app.charge)}</span>
                                    </>
                                  )}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => navigate(`/track/${app.id}`)}
                                className="btn-primary py-2 px-4 text-sm whitespace-nowrap"
                              >
                                Details
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Mobile View for Applications */}
            {filteredApps.length > 0 && (
              <div className="sm:hidden divide-y divide-slate-100">
                {filteredApps.map(app => {
                  const payable = isApplicationPayableOnline(app);
                  const isThisPaying = payingAppId === app.id;
                  const txRef = app.transactionRef || app.razorpayPaymentId;
                  return (
                    <div key={app.id} className="p-5 space-y-3.5">
                      <div className="flex justify-between items-start gap-2">
                        <div className="min-w-0">
                          <div className="text-xs text-slate-400 font-mono font-bold mb-1 break-all">{app.id}</div>
                          <div className="font-bold text-navy text-base">{app.serviceName}</div>
                          {app.subserviceName && <div className="text-xs text-slate-500">{app.subserviceName}</div>}
                        </div>
                        <span className={`badge shrink-0 ${getStatusBadge(app.status)}`}>
                          {app.status}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 border border-slate-100 px-3 py-2">
                        <div className="text-xs text-slate-600">
                          <span className="font-bold text-navy">{formatRupees(app.charge)}</span>
                          <span className="mx-1.5 text-slate-300">•</span>
                          <span>{formatPaymentMethodLabel(app.paymentMethod)}</span>
                        </div>
                        <span className={`badge ${getPaymentBadgeClass(app)}`}>
                          {formatPaymentStatusLabel(app)}
                        </span>
                      </div>

                      {txRef && (
                        <div className="text-xs font-mono text-green-700 break-all">
                          Transaction Ref: {txRef}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <div className="text-xs text-slate-400">
                          {new Date(app.date).toLocaleDateString()}
                        </div>
                        <div className="flex flex-wrap gap-2 w-full sm:w-auto justify-end">
                          {payable && (
                            <button
                              type="button"
                              disabled={Boolean(payingAppId)}
                              data-testid={`track-mobile-pay-now-${app.id}`}
                              onClick={() => handlePay(app)}
                              className="flex-1 sm:flex-none bg-green-600 text-white py-2.5 px-4 text-xs rounded-lg font-bold hover:bg-green-700 transition flex items-center justify-center gap-1.5 shadow-sm disabled:opacity-60"
                            >
                              {isThisPaying ? (
                                <>
                                  <span className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                                  <span>Processing...</span>
                                </>
                              ) : (
                                <>
                                  <IconRenderer name="credit-card" className="w-3.5 h-3.5" />
                                  <span>Pay Now — {formatRupees(app.charge)}</span>
                                </>
                              )}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => navigate(`/track/${app.id}`)}
                            className="btn-primary py-2.5 px-5 text-xs"
                          >
                            View Details
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}

        {/* Show Orders Table */}
        {(filterType === 'all' || filterType === 'orders') && filteredOrders.length > 0 && (
          <>
            <div className="overflow-x-auto hidden sm:block">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-green-600 text-white">
                    <th className="px-4 py-3 font-semibold">Order ID</th>
                    <th className="px-4 py-3 font-semibold">Product</th>
                    <th className="px-4 py-3 font-semibold">Total</th>
                    <th className="px-4 py-3 font-semibold">Order Status</th>
                    <th className="px-4 py-3 font-semibold">Payment</th>
                    <th className="px-4 py-3 font-semibold">Date</th>
                    <th className="px-4 py-3 font-semibold">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredOrders.map(order => {
                    const items = getOrderItems(order);
                    return (
                      <tr key={order.id} className="hover:bg-slate-50 transition-colors">
                        <td className="px-4 py-3 font-medium font-mono text-sm text-green-700">{order.id}</td>
                        <td className="px-4 py-3">
                          <div className="font-bold text-navy">{items[0]?.productName || 'Store Product'}</div>
                          <div className="text-xs text-slate-400">{items.length} item{items.length !== 1 ? 's' : ''}</div>
                        </td>
                        <td className="px-4 py-3 font-bold text-navy">₹{order.total}</td>
                        <td className="px-4 py-3">
                          <span className={`badge ${
                            order.orderStatus === 'delivered' ? 'bg-green-500' :
                            order.orderStatus === 'shipped' ? 'bg-blue-500' :
                            order.orderStatus === 'processing' ? 'bg-orange-500' :
                            order.orderStatus === 'cancelled' ? 'bg-red-500' :
                            'bg-slate-500'
                          }`}>
                            {order.orderStatus}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <span className={`badge ${
                            order.paymentStatus === 'completed' ? 'bg-green-500' :
                            order.paymentStatus === 'pending' ? 'bg-yellow-500' :
                            'bg-red-500'
                          }`}>
                            {order.paymentStatus}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-500 text-sm">
                          {new Date(order.createdAt).toLocaleDateString()}
                        </td>
                        <td className="px-4 py-3">
                          <button
                            onClick={() => {
                              setSelectedOrder(order);
                              setIsOrderDetailModalOpen(true);
                            }}
                            className="btn-primary py-2 px-6 text-sm"
                          >
                            Details
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile View for Orders */}
            <div className="sm:hidden divide-y divide-slate-100">
              {filteredOrders.map(order => {
                const items = getOrderItems(order);
                return (
                  <div key={order.id} className="p-6 space-y-4">
                    <div className="flex justify-between items-start">
                      <div>
                        <div className="text-xs text-green-600 font-mono font-bold mb-1">{order.id}</div>
                        <div className="font-bold text-navy text-lg">{items[0]?.productName || 'Store Product'}</div>
                        <div className="text-xs text-slate-500">{items.length} item{items.length !== 1 ? 's' : ''}</div>
                      </div>
                      <span className={`badge ${
                        order.orderStatus === 'delivered' ? 'bg-green-500' :
                        order.orderStatus === 'shipped' ? 'bg-blue-500' :
                        order.orderStatus === 'processing' ? 'bg-orange-500' :
                        order.orderStatus === 'cancelled' ? 'bg-red-500' :
                        'bg-slate-500'
                      }`}>
                        {order.orderStatus}
                      </span>
                    </div>
                    <div className="flex justify-between items-center pt-2 border-t border-slate-100">
                      <div className="space-y-1">
                        <div className="font-bold text-navy">₹{order.total}</div>
                        <div className="text-xs text-slate-400">
                          {new Date(order.createdAt).toLocaleDateString()}
                        </div>
                      </div>
                      <button
                        onClick={() => {
                          setSelectedOrder(order);
                          setIsOrderDetailModalOpen(true);
                        }}
                        className="btn-primary py-2 px-6 text-xs"
                      >
                        View Details
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}

        {/* Empty State */}
        {!isLoadingAny && filteredApps.length === 0 && filteredOrders.length === 0 && (
          <div className="p-10 text-center space-y-4">
            <div className="text-slate-400 font-medium">
              {totalUserRecords === 0
                ? 'You have not placed any applications or store orders yet.'
                : 'No applications or orders found matching your current search or filter.'}
            </div>
            {totalUserRecords === 0 ? (
              <div className="flex justify-center gap-3">
                <Link to="/services" className="btn-outline text-sm py-2 px-4">Browse Services</Link>
                <Link to="/store" className="btn-primary text-sm py-2 px-4">Visit Store</Link>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => { setSearch(''); setFilterType('all'); setFilterStatus('all'); }}
                className="btn-outline text-sm py-2 px-4"
              >
                Reset Filters
              </button>
            )}
          </div>
        )}
      </div>

      {/* Guest Order-ID tracker is for logged-out/guest users; signed-in users see it only when opened via a tracking link */}
      {Boolean(searchParams.get('orderId')) && guestTrackerCard}

      {/* Verification overlay while Razorpay payment is being confirmed */}
      {verifyingAppId && (
        <div className="fixed inset-0 app-safe-inset z-[3000] flex items-center justify-center bg-slate-950/70 p-6" role="alert" aria-live="assertive">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 text-center shadow-lg sm:p-8">
            <div className="mx-auto mb-5 h-12 w-12 animate-spin rounded-full border-4 border-slate-200 border-t-primary" />
            <p className="text-base font-semibold leading-relaxed text-navy">
              Verifying your payment securely. Please do not refresh or close this page.
            </p>
          </div>
        </div>
      )}

      {/* Order Detail Modal */}
      {isOrderDetailModalOpen && selectedOrder && (
        <OrderDetailModal
          order={selectedOrder}
          onClose={() => { setIsOrderDetailModalOpen(false); setSelectedOrder(null); }}
          currentUser={user}
        />
      )}
    </div>
  );
}
