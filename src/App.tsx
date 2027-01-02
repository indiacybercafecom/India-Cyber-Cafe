import { BrowserRouter as Router, Routes, Route, Navigate, useNavigate, useLocation, useParams } from 'react-router-dom';
import { useEffect, useState, useRef, lazy, Suspense, useMemo } from 'react';
import { filterVisibleServices, filterVisibleProducts } from './utils/visibility';
import { useAuth } from './hooks/useAuth';
import { useServices } from './hooks/useServices';
import { useProducts } from './hooks/useProducts';
import { useProductCategories } from './hooks/useProductCategories';
import { useApplications } from './hooks/useApplications';
import { useOrders } from './hooks/useOrders';
import { useUsers } from './hooks/useUsers';
import { useGateways } from './hooks/useGateways';
import { useProductReviews } from './hooks/useProductReviews';
import { useDocuments } from './hooks/useDocuments';
import { Navbar, APP_HEADER_OFFSET_CLASS } from './components/Navbar';
import { useSmartBack } from './hooks/useSmartBack';
import { recordVisit } from './utils/appNavigation';
import { resolvePageTitle } from './utils/pageTitle';
import { Sidebar } from './components/Sidebar';
import { AuthModal } from './components/AuthModal';
import { ToastContainer } from './components/Toast';
import { Home } from './pages/Home';
import { NotFound } from './pages/NotFound';
import { PageSkeleton, CheckoutSkeleton, ServicesSkeleton, ProfileSkeleton, TrackSkeleton, OperatorSkeleton, AdminSkeleton, StoreSkeleton, PriceListSkeleton } from './components/Skeleton';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Footer } from './components/Footer';
import { ScrollToTop } from './components/ScrollToTop';
import { ApplicationDetailsModal } from './components/ApplicationDetailsModal';
import { ServiceBuilderModal } from './components/ServiceBuilderModal';
import { UserManageModal } from './components/UserManageModal';
import { ConfirmationModal, LogoutChoiceModal } from './components/ConfirmationModal';
import { auth } from './firebase';
import { signOut } from 'firebase/auth';
import { showToast } from './components/Toast';
import { ConsentBanner } from './components/ConsentBanner';
import { VisitorTracker } from './components/VisitorTracker';
import { clearAllDrafts } from './utils/applyDraftStore';
import { Service, Application, UserProfile } from './types';
import { isAdminUser, isOperatorUser, isUserDisabled } from './utils/permissions';

// Lazy load other pages
const Services = lazy(() => import('./pages/Services').then(m => ({ default: m.Services })));
const ServiceDetail = lazy(() => import('./pages/ServiceDetail').then(m => ({ default: m.ServiceDetail })));
const Apply = lazy(() => import('./pages/Apply').then(m => ({ default: m.Apply })));
const Track = lazy(() => import('./pages/Track').then(m => ({ default: m.Track })));
const Profile = lazy(() => import('./pages/Profile').then(m => ({ default: m.Profile })));
const Admin = lazy(() => import('./pages/Admin').then(m => ({ default: m.Admin })));
const Operator = lazy(() => import('./pages/Operator').then(m => ({ default: m.Operator })));
const Login = lazy(() => import('./pages/Login').then(m => ({ default: m.Login })));
const GoogleStart = lazy(() => import('./pages/GoogleStart').then(m => ({ default: m.GoogleStart })));
const Register = lazy(() => import('./pages/Register').then(m => ({ default: m.Register })));
const ForgotPassword = lazy(() => import('./pages/ForgotPassword').then(m => ({ default: m.ForgotPassword })));
const ResetPassword = lazy(() => import('./pages/ResetPassword').then(m => ({ default: m.ResetPassword })));
const Legal = lazy(() => import('./pages/Legal').then(m => ({ default: m.Legal })));
const PrivacyRequest = lazy(() => import('./pages/PrivacyRequest').then(m => ({ default: m.PrivacyRequestPage })));
const Store = lazy(() => import('./pages/Store').then(m => ({ default: m.Store })));
const StoreProduct = lazy(() => import('./pages/StoreProduct').then(m => ({ default: m.StoreProduct })));
const StoreCheckout = lazy(() => import('./pages/StoreCheckout').then(m => ({ default: m.StoreCheckout })));
const OrderConfirmation = lazy(() => import('./pages/OrderConfirmation').then(m => ({ default: m.OrderConfirmation })));
const DigitalDownload = lazy(() => import('./pages/DigitalDownload').then(m => ({ default: m.DigitalDownload })));
const PriceList = lazy(() => import('./pages/PriceList').then(m => ({ default: m.PriceList })));
const Pay = lazy(() => import('./pages/Pay').then(m => ({ default: m.Pay })));
const FormsDocuments = lazy(() => import('./pages/FormsDocuments').then(m => ({ default: m.FormsDocuments })));
const FormsDocumentDetail = lazy(() => import('./pages/FormsDocuments').then(m => ({ default: m.FormsDocumentDetail })));
const MyDocuments = lazy(() => import('./pages/MyDocuments').then(m => ({ default: m.MyDocuments })));
const AccountDeletion = lazy(() => import('./pages/AccountDeletion').then(m => ({ default: m.AccountDeletion })));
const Sitemap = lazy(() => import('./pages/Sitemap').then(m => ({ default: m.Sitemap })));
const Tools = lazy(() => import('./pages/Tools').then(m => ({ default: m.Tools })));
const PdfTools = lazy(() => import('./pages/Tools').then(m => ({ default: m.PdfTools })));
const ImageTools = lazy(() => import('./pages/Tools').then(m => ({ default: m.ImageTools })));
const PdfToImage = lazy(() => import('./pages/Tools').then(m => ({ default: m.PdfToImage })));
const ImageToPdf = lazy(() => import('./pages/Tools').then(m => ({ default: m.ImageToPdf })));
const MergePdf = lazy(() => import('./pages/Tools').then(m => ({ default: m.MergePdf })));
const SplitPdf = lazy(() => import('./pages/Tools').then(m => ({ default: m.SplitPdf })));
const CompressPdf = lazy(() => import('./pages/tools/CompressPdf'));
const PdfToOffice = lazy(() => import('./pages/tools/PdfToOffice'));
const ProtectPdf = lazy(() => import('./pages/tools/ProtectPdf'));
const UnlockPdf = lazy(() => import('./pages/tools/UnlockPdf'));
const EditPdf = lazy(() => import('./pages/tools/EditPdf'));
const EditImage = lazy(() => import('./pages/tools/EditImage'));
const ImageConverter = lazy(() => import('./pages/tools/ImageConverter'));

// Preload function
const preloadPages = () => {
  const pages = [
    () => import('./pages/Services'),
    () => import('./pages/Track'),
    () => import('./pages/Profile'),
    () => import('./pages/Login'),
    () => import('./pages/Store'),
  ];
  pages.forEach(p => p());
};

function AppContent() {
  const navigate = useNavigate();
  const location = useLocation();
  const isAdminRoute = location.pathname === '/admin' || location.pathname.startsWith('/admin/');
  const isOperatorRoute = location.pathname === '/operator' || location.pathname.startsWith('/operator/');
  const isTrackRoute = location.pathname.startsWith('/track');
  const isApplyRoute = location.pathname.startsWith('/services/') && location.pathname.split('/').filter(Boolean).length >= 3;
  const isCheckoutRoute = location.pathname.startsWith('/store/') && location.pathname.endsWith('/checkout');
  const { user, authUser, loading: authLoading, profileLoading, profileError } = useAuth();
  const profileUnavailable = !!authUser && !profileLoading && (!user || !!profileError);
  const userIsAdmin = isAdminUser(user);
  const userIsOperator = isOperatorUser(user);
  const userIsDisabled = isUserDisabled(user);

  // Home/public data (loaded always, cache-first)
  const { services: allServices, loading: servicesLoading, error: servicesError, retry: retryServices, addService, updateService, deleteService, setServiceHidden, setSubserviceHidden } = useServices();
  const { products: allProducts, loading: productsLoading, error: productsError, retry: retryProducts, addProduct, updateProduct, deleteProduct, setProductHidden } = useProducts();
  // Public surfaces only ever see visible catalog items; the Admin panel gets the full lists.
  const services = useMemo(() => filterVisibleServices(allServices), [allServices]);
  const products = useMemo(() => filterVisibleProducts(allProducts), [allProducts]);
  const { productCategories, addProductCategory, updateProductCategory, deleteProductCategory } = useProductCategories();
  const isDocumentDetailRoute = location.pathname.startsWith('/forms-documents/') && location.pathname !== '/forms-documents';
  const { documents, categories: documentCategories, saveDocument, deleteDocument, saveCategory: saveDocumentCategory, deleteCategory: deleteDocumentCategory } = useDocuments(
    (isAdminRoute && userIsAdmin) || isDocumentDetailRoute,
    isAdminRoute && userIsAdmin
  );

  // App-style header: centered page title + intelligent Back navigation.
  const handleHeaderBack = useSmartBack();
  const isHomeRoute = location.pathname === '/';
  const headerTitle = resolvePageTitle(location.pathname, {
    services,
    products,
    productCategories,
    documents,
    documentCategories,
  });
  useEffect(() => {
    recordVisit(location.pathname, location.search);
  }, [location.pathname, location.search, location.key]);

  // User-specific data (loaded only when user is authenticated)
  const userApplications = useApplications(
    isTrackRoute && user && !userIsAdmin && !userIsDisabled
      ? { mode: 'user', uid: user.uid }
      : isOperatorRoute && userIsOperator && user?.email
        ? { mode: 'operator', uid: user.uid, operatorEmail: user.email }
        : { mode: 'disabled' }
  );
  const userOrders = useOrders(
    isTrackRoute && user && !userIsAdmin && !userIsDisabled
      ? { mode: 'user', uid: user.uid }
      : { mode: 'disabled' }
  );

  // Admin-only data (loaded only when user is admin)
  const adminApplications = useApplications(
    isAdminRoute && userIsAdmin ? { mode: 'admin' } : { mode: 'disabled' }
  );
  const adminUsers = useUsers(isAdminRoute && userIsAdmin);
  const gateways = useGateways(
    (isAdminRoute && userIsAdmin) ||
    (isApplyRoute && !!user && !userIsDisabled) ||
    (isTrackRoute && !!user && !userIsDisabled)
  );
  const adminOrders = useOrders(
    isAdminRoute && userIsAdmin ? { mode: 'admin' } : { mode: 'disabled' }
  );
  const adminReviews = useProductReviews(undefined, isAdminRoute && userIsAdmin);
  
  // Local state
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [selectedApp, setSelectedApp] = useState<Application | null>(null);
  const [isServiceBuilderOpen, setIsServiceBuilderOpen] = useState(false);
  const [editingService, setEditingService] = useState<Service | null>(null);
  const [selectedUser, setSelectedUser] = useState<UserProfile | null>(null);
  const [isLogoutConfirmOpen, setIsLogoutConfirmOpen] = useState(false);
  const [isLogoutChoiceOpen, setIsLogoutChoiceOpen] = useState(false);

  const operatorRouteMatch = location.pathname.match(/^\/operator\/applications\/([^/]+)$/);
  const operatorRouteAppId = operatorRouteMatch ? decodeURIComponent(operatorRouteMatch[1]) : null;
  const trackRouteMatch = location.pathname.match(/^\/track\/([^/]+)$/);
  const trackRouteAppId = trackRouteMatch ? decodeURIComponent(trackRouteMatch[1]) : null;
  const isRouteBackedAppView = Boolean(operatorRouteAppId || trackRouteAppId);

  const prevPathnameRef = useRef<string>(location.pathname);
  const routeModalOriginRef = useRef<'/operator' | '/track' | null>(null);
  const wasOpenedFromRouteRef = useRef(false);
  const closingRoutePathRef = useRef<string | null>(null);
  const ignoringPopStateCountRef = useRef(0);

  // Determine which data to use based on user role
  const applications = userIsAdmin ? adminApplications.applications : userApplications.applications;
  const orders = userIsAdmin ? adminOrders.orders : userOrders.orders;
  const users = userIsAdmin ? adminUsers.users : [];
  const applicationsLoading = userIsAdmin ? adminApplications.loading : userApplications.loading;
  const ordersLoading = userIsAdmin ? adminOrders.loading : userOrders.loading;
  const applicationsError = userIsAdmin ? adminApplications.error : userApplications.error;
  const ordersError = userIsAdmin ? adminOrders.error : userOrders.error;
  const usersLoading = adminUsers.loading;

  // Track route origin and clear closing guard once pathname settles away from dismissed route
  useEffect(() => {
    const prevPath = prevPathnameRef.current;
    if (prevPath !== location.pathname) {
      if (closingRoutePathRef.current && location.pathname !== closingRoutePathRef.current) {
        closingRoutePathRef.current = null;
      }
      if (operatorRouteAppId && prevPath === '/operator') {
        routeModalOriginRef.current = '/operator';
      } else if (trackRouteAppId && prevPath === '/track') {
        routeModalOriginRef.current = '/track';
      } else if (!isRouteBackedAppView) {
        routeModalOriginRef.current = null;
      }
      prevPathnameRef.current = location.pathname;
    }
  }, [location.pathname, operatorRouteAppId, trackRouteAppId, isRouteBackedAppView]);

  // Synchronize selectedApp with route URL (/operator/applications/:id and /track/:id)
  useEffect(() => {
    if (operatorRouteAppId && isOperatorRoute) {
      if (closingRoutePathRef.current === location.pathname) {
        return;
      }
      wasOpenedFromRouteRef.current = true;
      if (userIsDisabled || (!authLoading && !profileLoading && !userIsOperator)) {
        setSelectedApp(null);
        return;
      }
      if (!userApplications.loading) {
        const found = userApplications.applications.find((a) => a.id === operatorRouteAppId);
        if (found) {
          setSelectedApp((prev) => (prev === found ? prev : found));
        } else {
          setSelectedApp(null);
          showToast('Application not found or no longer assigned to you.', 'error');
          navigate('/operator', { replace: true });
        }
      }
      return;
    }

    if (trackRouteAppId) {
      if (closingRoutePathRef.current === location.pathname) {
        return;
      }
      wasOpenedFromRouteRef.current = true;
      return;
    }

    if (wasOpenedFromRouteRef.current) {
      wasOpenedFromRouteRef.current = false;
      setSelectedApp(null);
    }
  }, [
    location.pathname,
    operatorRouteAppId,
    trackRouteAppId,
    isRouteBackedAppView,
    isOperatorRoute,
    userIsOperator,
    userIsDisabled,
    authLoading,
    profileLoading,
    userApplications.loading,
    userApplications.applications,
    navigate,
  ]);

  // Keep an already-open selectedApp updated live and close if unassigned on operator routes
  useEffect(() => {
    if (!selectedApp) return;
    const updated = applications.find((a) => a.id === selectedApp.id);
    if (updated) {
      if (updated !== selectedApp) {
        setSelectedApp(updated);
      }
    } else if (isOperatorRoute && !userApplications.loading) {
      setSelectedApp(null);
      showToast('Application is no longer assigned to you.', 'info');
      if (operatorRouteAppId) {
        closingRoutePathRef.current = location.pathname;
        wasOpenedFromRouteRef.current = false;
        navigate('/operator', { replace: true });
      }
    }
  }, [
    selectedApp,
    applications,
    isOperatorRoute,
    userApplications.loading,
    operatorRouteAppId,
    location.pathname,
    navigate,
  ]);

  const hasNonRouteOverlay =
    isSidebarOpen ||
    (Boolean(selectedApp) && !isRouteBackedAppView) ||
    isServiceBuilderOpen ||
    Boolean(selectedUser) ||
    isLogoutConfirmOpen ||
    isLogoutChoiceOpen ||
    isAuthModalOpen;

  const hasNonRouteOverlayRef = useRef(hasNonRouteOverlay);
  hasNonRouteOverlayRef.current = hasNonRouteOverlay;

  // Back button handling for non-route modals and sidebar
  useEffect(() => {
    const handlePopState = () => {
      if (ignoringPopStateCountRef.current > 0) {
        ignoringPopStateCountRef.current -= 1;
        if (hasNonRouteOverlayRef.current && !window.history.state?.modal) {
          window.history.pushState(
            { ...(window.history.state && typeof window.history.state === 'object' ? window.history.state : {}), modal: true },
            ''
          );
        }
        return;
      }

      if (isSidebarOpen) {
        setIsSidebarOpen(false);
      } else if (isLogoutChoiceOpen) {
        setIsLogoutChoiceOpen(false);
      } else if (isLogoutConfirmOpen) {
        setIsLogoutConfirmOpen(false);
      } else if (selectedUser) {
        setSelectedUser(null);
      } else if (isServiceBuilderOpen) {
        setIsServiceBuilderOpen(false);
      } else if (selectedApp && !isRouteBackedAppView) {
        setSelectedApp(null);
      } else if (isAuthModalOpen) {
        setIsAuthModalOpen(false);
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [
    isSidebarOpen,
    selectedApp,
    isRouteBackedAppView,
    isServiceBuilderOpen,
    selectedUser,
    isLogoutConfirmOpen,
    isLogoutChoiceOpen,
    isAuthModalOpen,
  ]);

  // Push modal history entry ONLY for non-route overlays (preserve React Router history state)
  useEffect(() => {
    if (hasNonRouteOverlay && !window.history.state?.modal) {
      window.history.pushState(
        { ...(window.history.state && typeof window.history.state === 'object' ? window.history.state : {}), modal: true },
        ''
      );
    }
  }, [hasNonRouteOverlay]);

  const popNonRouteModalHistory = () => {
    if (window.history.state?.modal) {
      ignoringPopStateCountRef.current += 1;
      window.history.back();
    }
  };

  const closeSidebar = () => {
    setIsSidebarOpen(false);
    popNonRouteModalHistory();
  };

  const handleOpenTrackApp = (app: Application) => {
    if (closingRoutePathRef.current === location.pathname) {
      return;
    }
    setSelectedApp((prev) => (prev === app ? prev : app));
  };

  const handleOpenOperatorApp = (app: Application) => {
    closingRoutePathRef.current = null;
    routeModalOriginRef.current = '/operator';
    wasOpenedFromRouteRef.current = true;
    navigate(`/operator/applications/${app.id}`);
  };

  const handleCloseAppModal = () => {
    const currentPath = location.pathname;
    if (currentPath.startsWith('/track/')) {
      closingRoutePathRef.current = currentPath;
      wasOpenedFromRouteRef.current = false;
      setSelectedApp(null);
      if (routeModalOriginRef.current === '/track') {
        routeModalOriginRef.current = null;
        navigate(-1);
      } else {
        routeModalOriginRef.current = null;
        navigate('/track', { replace: true });
      }
    } else if (currentPath.startsWith('/operator/applications/')) {
      closingRoutePathRef.current = currentPath;
      wasOpenedFromRouteRef.current = false;
      setSelectedApp(null);
      if (routeModalOriginRef.current === '/operator') {
        routeModalOriginRef.current = null;
        navigate(-1);
      } else {
        routeModalOriginRef.current = null;
        navigate('/operator', { replace: true });
      }
    } else {
      setSelectedApp(null);
      popNonRouteModalHistory();
    }
  };

  // Preload pages after home page is ready
  useEffect(() => {
    const timer = setTimeout(preloadPages, 2000);
    return () => clearTimeout(timer);
  }, []);

  const handleLogout = async () => {
    try {
      setIsSidebarOpen(false);
      await signOut(auth);
      // Saved form drafts may contain personal documents – never leave them for the next person on a shared device.
      void clearAllDrafts();
      setIsLogoutConfirmOpen(false);
      setIsLogoutChoiceOpen(true);
    } catch (error: any) {
      showToast(error, 'error', 'Unable to sign out right now.');
    }
  };

  const handleSaveService = async (service: Service) => {
    try {
      if (editingService) {
        await updateService(service.id, service);
      } else {
        await addService(service);
      }
      setIsServiceBuilderOpen(false);
      setEditingService(null);
      showToast('Service saved successfully');
    } catch (error: any) {
      // The Service Builder shows the error and keeps its uploaded images until a save succeeds.
      throw error;
    }
  };

  const isEmbedMode = Boolean(
    new URLSearchParams(location.search).get('embed') === '1' ||
    new URLSearchParams(location.search).get('embed') === 'true'
  );

  if (isEmbedMode) {
    return (
      <div className="h-screen w-screen overflow-hidden bg-white">
        <ToastContainer />
        <main className="h-full w-full p-0 m-0 overflow-hidden">
          <ErrorBoundary>
            <Suspense fallback={<div className="flex h-screen w-screen items-center justify-center bg-slate-900 text-white font-medium">Loading Document...</div>}>
              <Routes>
                <Route path="/forms-documents/:categorySlug/:pdfSlug" element={<FormsDocumentDetail />} />
                <Route path="/forms-documents/:pdfSlug" element={<FormsDocumentDetail />} />
                <Route path="/forms-documents" element={<FormsDocuments />} />
                <Route path="*" element={<NotFound />} />
              </Routes>
            </Suspense>
          </ErrorBoundary>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <ScrollToTop />
      <ToastContainer />

      <Navbar
        user={user}
        authUser={authUser}
        loading={authLoading}
        onLoginClick={() =>
          isApplyRoute
            ? setIsAuthModalOpen(true)
            : navigate(`/login?redirect=${encodeURIComponent(`${location.pathname}${location.search}`)}`)
        }
        onMenuClick={() => setIsSidebarOpen(true)}
        onLogoClick={() => navigate('/')}
        variant={isHomeRoute ? 'home' : 'page'}
        title={headerTitle}
        onBackClick={handleHeaderBack}
      />

      <Sidebar
        isOpen={isSidebarOpen}
        onClose={closeSidebar}
        user={user}
        onNavigate={(page) => navigate(`/${page === 'home' ? '' : page}`)}
        onLogout={() => setIsLogoutConfirmOpen(true)}
      />

      <AuthModal
        isOpen={isAuthModalOpen}
        onClose={() => setIsAuthModalOpen(false)}
      />

      <main className={`${APP_HEADER_OFFSET_CLASS} pb-20 px-4 sm:px-6 lg:px-8 w-full mx-auto ${/^\/(admin|operator)/.test(location.pathname) ? 'max-w-[1600px]' : 'max-w-[1200px]'}`}>
        <ErrorBoundary>
          <Suspense fallback={<PageSkeleton />}>
            <Routes>
            {/* Home - renders immediately with cached/public data */}
            <Route
              path="/"
              element={
                <Home
                  onNavigate={(p) => navigate(`/${p === 'home' ? '' : p}`)}
                  services={services}
                  products={products}
                  onSelectService={() => {}}
                  loading={servicesLoading}
                />
              }
            />
            <Route path="/auth/google-start" element={<GoogleStart />} />
            <Route path="/login" element={<Login user={user} authUser={authUser} authLoading={authLoading} />} />
            <Route path="/register" element={<Register user={user} />} />
            <Route path="/forgot-password" element={<ForgotPassword />} />
            <Route path="/reset-password" element={<ResetPassword />} />
            <Route path="/legal/:type" element={<Legal />} />
            <Route path="/privacy-policy" element={<Navigate to="/legal/privacy" replace />} />
            <Route path="/terms-and-conditions" element={<Navigate to="/legal/terms" replace />} />
            <Route path="/my-documents" element={<MyDocuments />} />
            <Route path="/my-documents/*" element={<MyDocuments />} />
            <Route path="/about" element={<Legal />} />
            <Route path="/contact" element={<Legal />} />
            <Route path="/privacy-request" element={<PrivacyRequest />} />
            <Route path="/privacy-request/track" element={<PrivacyRequest />} />
            <Route path="/account/delete" element={<AccountDeletion />} />
            <Route path="/account/delete-data" element={<AccountDeletion preselect="personal_data" />} />
            <Route path="/account/delete-account" element={<AccountDeletion preselect="account" />} />
            <Route path="/delete-account" element={<Navigate to="/account/delete" replace />} />
            <Route path="/payment-policy" element={<Navigate to="/legal/terms" />} />
            <Route path="/refund-policy" element={<Navigate to="/legal/refund" />} />
            <Route path="/pay" element={<Pay />} />
            <Route path="/sitemap.html" element={<Sitemap services={services} products={products} categories={productCategories} documents={documents} />} />
            <Route path="/sitemap" element={<Navigate to="/sitemap.html" replace />} />
            <Route path="/404" element={<NotFound />} />
            {/* Services - public data only */}
            <Route path="/services" element={<Services services={services} />} />
            {/* Tools - client-side only, no data */}
            <Route path="/tools" element={<Tools />} />
            <Route path="/tools/pdf" element={<PdfTools />} />
            <Route path="/tools/pdf/pdf-to-image" element={<PdfToImage />} />
            <Route path="/tools/pdf/merge-pdf" element={<MergePdf />} />
            <Route path="/tools/pdf/split-pdf" element={<SplitPdf />} />
            <Route path="/tools/pdf/compress-pdf" element={<CompressPdf />} />
            <Route path="/tools/pdf/pdf-to-word-excel-ppt" element={<PdfToOffice />} />
            <Route path="/tools/pdf/protect-pdf" element={<ProtectPdf />} />
            <Route path="/tools/pdf/unlock-pdf" element={<UnlockPdf />} />
            <Route path="/tools/pdf/edit-pdf" element={<EditPdf />} />
            <Route path="/tools/image" element={<ImageTools />} />
            <Route path="/tools/image/image-to-pdf" element={<ImageToPdf />} />
            <Route path="/tools/image/edit-image" element={<EditImage />} />
            <Route path="/tools/image/image-converter" element={<ImageConverter />} />
            <Route path="/price-list" element={<PriceList services={services} products={products} categories={productCategories} />} />
            <Route path="/forms-documents" element={<FormsDocuments />} />
            <Route path="/forms-documents/:categorySlug/:pdfSlug" element={<FormsDocumentDetail />} />
            <Route path="/forms-documents/:categorySlug" element={<FormsDocuments />} />
            <Route path="/services/:serviceId" element={<ServiceDetail services={services} isLoading={servicesLoading} error={servicesError} onRetry={retryServices} />} />
            {/* Apply - guest-accessible form; services + gateways loaded on demand */}
            <Route
              path="/services/:serviceId/:subserviceName"
              element={
                <Apply
                  services={services}
                  isLoading={servicesLoading}
                  error={servicesError}
                  onRetry={retryServices}
                  user={user && !userIsDisabled ? user : null}
                  authUser={authUser}
                  authLoading={authLoading || (Boolean(authUser) && profileLoading)}
                  profileUnavailable={profileUnavailable}
                  userDisabled={userIsDisabled}
                  gateways={gateways.gateways}
                  onLoginClick={() => setIsAuthModalOpen(true)}
                  onSuccess={() => navigate('/track')}
                />
              }
            />
            {/* Store Routes - products + categories */}
            <Route
              path="/store"
              element={
                <Store
                  products={products}
                  categories={productCategories}
                  isLoading={productsLoading}
                  error={productsError}
                  onRetry={retryProducts}
                />
              }
            />
            <Route path="/store/order-confirmation" element={<OrderConfirmation />} />
            {/* Store category pages (SEO landing pages, e.g. /store/t-shirts) */}
            <Route
              path="/store/:categoryId"
              element={
                <Store
                  products={products}
                  categories={productCategories}
                  isLoading={productsLoading}
                  error={productsError}
                  onRetry={retryProducts}
                />
              }
            />
            <Route
              path="/store/download/:token"
              element={
                <DigitalDownload
                  authUser={authUser}
                  authLoading={authLoading || (Boolean(authUser) && profileLoading)}
                />
              }
            />
            <Route
              path="/store/:categoryId/:productId/checkout"
              element={
                authLoading || (authUser && profileLoading) ? (
                  <CheckoutSkeleton />
                ) : (
                  <StoreCheckout
                    products={products}
                    user={user && !userIsDisabled ? user : null}
                    authLoading={authLoading || (Boolean(authUser) && profileLoading)}
                    isLoading={productsLoading}
                    error={productsError}
                    onRetry={retryProducts}
                    onOrderSuccess={userOrders.refresh}
                  />
                )
              }
            />
            {/* StoreProduct - products + reviews for specific product */}
            <Route
              path="/store/:categoryId/:productId"
              element={
                <StoreProductRoute
                  products={products}
                  user={user && !userIsDisabled ? user : null}
                  authLoading={authLoading || (Boolean(authUser) && profileLoading)}
                  isLoading={productsLoading}
                  error={productsError}
                  onRetry={retryProducts}
                />
              }
            />
            {/* Guest Order Tracker */}
            <Route
              path="/track-order"
              element={
                <Track
                  applications={[]}
                  orders={[]}
                  user={user || null}
                  gateways={[]}
                  onViewDetails={handleOpenTrackApp}
                  onUpdateApp={async () => {}}
                  guestOnly
                />
              }
            />
            {/* Track - user applications + orders (with guest tracking fallback when logged out) */}
            <Route
              path="/track"
              element={
                authLoading || (authUser && profileLoading) ? (
                  <TrackSkeleton />
                ) : authUser && user ? (
                  <Track
                    applications={applications}
                    orders={orders}
                    user={user}
                    gateways={gateways.gateways}
                    onViewDetails={handleOpenTrackApp}
                    onUpdateApp={userApplications.updateApplication}
                    onApplicationUpdated={(updatedApp) => {
                      setSelectedApp((prev) => (prev && prev.id === updatedApp.id ? { ...prev, ...updatedApp } : prev));
                    }}
                    ordersLoading={ordersLoading}
                    ordersError={ordersError}
                    onRetryOrders={userIsAdmin ? adminOrders.retry : userOrders.retry}
                    applicationsLoading={applicationsLoading}
                    applicationsError={applicationsError}
                  />
                ) : (
                  <Track
                    applications={[]}
                    orders={[]}
                    user={null}
                    gateways={[]}
                    onViewDetails={handleOpenTrackApp}
                    onUpdateApp={async () => {}}
                  />
                )
              }
            />
            <Route
              path="/track/:applicationId"
              element={
                authLoading || (authUser && profileLoading) ? (
                  <TrackSkeleton />
                ) : authUser && user ? (
                  <Track
                    applications={applications}
                    orders={orders}
                    user={user}
                    gateways={gateways.gateways}
                    onViewDetails={handleOpenTrackApp}
                    onUpdateApp={userApplications.updateApplication}
                    onApplicationUpdated={(updatedApp) => {
                      setSelectedApp((prev) => (prev && prev.id === updatedApp.id ? { ...prev, ...updatedApp } : prev));
                    }}
                    ordersLoading={ordersLoading}
                    ordersError={ordersError}
                    onRetryOrders={userIsAdmin ? adminOrders.retry : userOrders.retry}
                    applicationsLoading={applicationsLoading}
                    applicationsError={applicationsError}
                  />
                ) : (
                  <Navigate
                    to={`/login?redirect=${encodeURIComponent(location.pathname)}`}
                  />
                )
              }
            />
            <Route
              path="/profile"
              element={
                authLoading ? (
                  <ProfileSkeleton />
                ) : authUser && profileLoading ? (
                  <ProfileSkeleton />
                ) : profileUnavailable ? (
                  <Navigate to="/" />
                ) : user ? (
                  <Profile user={user} />
                ) : authUser ? (
                  <Navigate to="/" />
                ) : (
                  <Navigate to="/" />
                )
              }
            />
            {/* Operator - strictly assigned applications */}
            <Route
              path="/operator"
              element={
                authLoading || (authUser && profileLoading) ? (
                  <OperatorSkeleton />
                ) : !authUser ? (
                  <Navigate to={`/login?redirect=${encodeURIComponent(location.pathname)}`} replace />
                ) : profileUnavailable || !userIsOperator || !user ? (
                  <Navigate to="/" replace />
                ) : (
                  <Operator
                    applications={userApplications.applications}
                    user={user}
                    loading={userApplications.loading}
                    error={userApplications.error}
                    onViewApp={handleOpenOperatorApp}
                  />
                )
              }
            />
            <Route
              path="/operator/applications/:applicationId"
              element={
                authLoading || (authUser && profileLoading) ? (
                  <OperatorSkeleton />
                ) : !authUser ? (
                  <Navigate to={`/login?redirect=${encodeURIComponent(location.pathname)}`} replace />
                ) : profileUnavailable || !userIsOperator || !user ? (
                  <Navigate to="/" replace />
                ) : (
                  <Operator
                    applications={userApplications.applications}
                    user={user}
                    loading={userApplications.loading}
                    error={userApplications.error}
                    onViewApp={handleOpenOperatorApp}
                  />
                )
              }
            />
            {/* Admin - all data */}
            <Route
              path="/admin"
              element={<Navigate to="/admin/applications" replace />}
            />
            <Route
              path="/admin/:section"
              element={
                authLoading || (authUser && profileLoading) ? (
                  <AdminSkeleton />
                ) : !authUser ? (
                  <Navigate to={`/login?redirect=${encodeURIComponent(location.pathname)}`} replace />
                ) : profileUnavailable || !userIsAdmin || !user ? (
                  <Navigate to="/" replace />
                ) : (
                  <Admin
                    applications={adminApplications.applications}
                    users={users}
                    services={allServices}
                    gateways={gateways.gateways}
                    products={allProducts}
                    onSetServiceHidden={setServiceHidden}
                    onSetSubserviceHidden={setSubserviceHidden}
                    onSetProductHidden={setProductHidden}
                    productCategories={productCategories}
                    documents={documents}
                    documentCategories={documentCategories}
                    orders={orders}
                    productReviews={adminReviews.productReviews}
                    onViewApp={setSelectedApp}
                    onDeleteApp={adminApplications.deleteApplication}
                    onEditService={(s) => {
                      setEditingService(s);
                      setIsServiceBuilderOpen(true);
                    }}
                    onAddService={() => {
                      setEditingService(null);
                      setIsServiceBuilderOpen(true);
                    }}
                    onDeleteService={deleteService}
                    onManageUser={setSelectedUser}
                    onAddGateway={gateways.addGateway}
                    onUpdateGateway={gateways.updateGateway}
                    onDeleteGateway={gateways.deleteGateway}
                    onEditProduct={async (id: string, data: any) => {
                      const existingProduct = allProducts.find((p) => p.id === id);
                      if (existingProduct) {
                        await updateProduct(id, data);
                      } else {
                        await addProduct(data);
                      }
                    }}
                    onAddProduct={() => {}}
                    onDeleteProduct={deleteProduct}
                    onViewOrder={setSelectedApp as any}
                    onUpdateOrder={adminOrders.updateOrder}
                    onDeleteOrder={adminOrders.deleteOrder}
                    onAddCategory={addProductCategory}
                    onUpdateCategory={updateProductCategory}
                    onDeleteCategory={deleteProductCategory}
                    onDeleteProductReview={async (id: string) => {
                      // Admin review delete
                    }}
                    onUpdateProductReview={adminReviews.updateProductReview}
                    onSaveDocument={saveDocument}
                    onDeleteDocument={deleteDocument}
                    onSaveDocumentCategory={saveDocumentCategory}
                    onDeleteDocumentCategory={deleteDocumentCategory}
                    currentUser={user}
                  />
                )
              }
            />
            <Route path="*" element={<NotFound />} />
            </Routes>
          </Suspense>
        </ErrorBoundary>
      </main>

      {selectedApp && user && (
        <ApplicationDetailsModal
          key={selectedApp.id}
          app={selectedApp}
          onClose={handleCloseAppModal}
          currentUser={user}
          operators={userIsAdmin ? users.filter((u) => u.role === 'operator' && !u.disabled) : []}
          gateways={gateways.gateways}
          onApplicationUpdated={(updatedApp) => {
            setSelectedApp((prev) => (prev && prev.id === updatedApp.id ? { ...prev, ...updatedApp } : prev));
          }}
        />
      )}

      {isServiceBuilderOpen && (
        <ServiceBuilderModal
          service={editingService}
          onClose={() => {
            setIsServiceBuilderOpen(false);
            setEditingService(null);
            popNonRouteModalHistory();
          }}
          onSave={handleSaveService}
        />
      )}

      {selectedUser && (
        <UserManageModal
          user={selectedUser}
          onClose={() => {
            setSelectedUser(null);
            popNonRouteModalHistory();
          }}
        />
      )}

      <Footer />
      <ConsentBanner />
      <VisitorTracker />

      <ConfirmationModal
        isOpen={isLogoutConfirmOpen}
        onClose={() => setIsLogoutConfirmOpen(false)}
        onConfirm={handleLogout}
        title="Logout Confirmation"
        message="Are you sure you want to logout from your account?"
        confirmText="Logout"
        type="warning"
      />

      <LogoutChoiceModal
        isOpen={isLogoutChoiceOpen}
        onClose={() => setIsLogoutChoiceOpen(false)}
        onChoice={(choice) => {
          setIsLogoutChoiceOpen(false);
          if (choice === 'relogin') {
            navigate('/login');
          } else {
            navigate('/');
          }
        }}
      />
    </div>
  );
}

// Component to handle StoreProduct route with proper review loading
function StoreProductRoute({ products, user, authLoading, isLoading, error, onRetry }: { products: any[]; user: UserProfile | null; authLoading: boolean; isLoading: boolean; error: Error | null; onRetry: () => void }) {
  const { productId: routeProductId } = useParams<{ productId: string }>();
  // Resolve SEO permalinks (e.g. /store/t-shirts/mens-t-shirts) to the real product id for reviews.
  const productId =
    products.find(p => p.id === routeProductId)?.id ||
    products.find(p => Boolean(p.permalink) && p.permalink === routeProductId)?.id ||
    routeProductId;
  const { productReviews, addProductReview } = useProductReviews(productId);

  return (
    <StoreProduct
      products={products}
      reviews={productReviews}
      user={user}
      authLoading={authLoading}
      isLoading={isLoading}
      error={error}
      onRetry={onRetry}
      onAddReview={addProductReview}
    />
  );
}

export default function App() {
  return (
    <Router>
      <AppContent />
    </Router>
  );
}

