import { useState, useMemo, useEffect } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import { IconRenderer } from '../components/Icons';
import { Product, ProductReview, UserProfile } from '../types';
import { SEO } from '../components/SEO';
import { buildSeoDescription, productUrlSlug, truncateAtWord } from '../utils/seoContent';
import { ShareButton } from '../components/ShareButton';
import { getProductShareData } from '../utils/shareUtils';
import { ReviewSection } from '../components/ReviewSection';
import { StoreProductDetailSkeleton } from '../components/Skeleton';
import { useLoadingState } from '../hooks/useLoadingState';
import { useProductReviews } from '../hooks/useProductReviews';
import { getFriendlyErrorMessage } from '../utils/errorHandler';
import { loadCheckoutDraft, saveCheckoutDraft } from '../utils/digitalDownload';

interface StoreProductProps {
  products: Product[];
  reviews?: ProductReview[];
  user: UserProfile | null;
  authLoading?: boolean;
  isLoading?: boolean;
  error?: Error | null;
  onRetry?: () => void;
  onAddReview: (review: Omit<ProductReview, 'id'>) => Promise<void>;
}

export function StoreProduct({ products, reviews: externalReviews, user, authLoading = false, isLoading = false, error = null, onRetry, onAddReview }: StoreProductProps) {
  const { productId: routeProductId, categoryId } = useParams<{ productId: string; categoryId: string }>();
  // Product URLs may use the admin-set permalink (SEO slug) or the raw product id.
  const routeMatchedProduct =
    products.find(p => p.id === routeProductId) ||
    products.find(p => Boolean(p.permalink) && p.permalink === routeProductId);
  const productId = routeMatchedProduct?.id ?? routeProductId;
  const navigate = useNavigate();
  const location = useLocation();
  const [selectedImageIndex, setSelectedImageIndex] = useState(0);
  const [quantity, setQuantity] = useState<number>(() => {
    const qtyFromUrl = Number(new URLSearchParams(location.search).get('qty'));
    if (Number.isFinite(qtyFromUrl) && qtyFromUrl >= 1) return Math.floor(qtyFromUrl);
    const saved = loadCheckoutDraft(productId);
    if (saved?.quantity && saved.quantity >= 1) return Math.floor(saved.quantity);
    return 1;
  });
  
  // Load reviews for this product using the hook
  const { productReviews: hookReviews, addProductReview } = useProductReviews(productId);
  
  // Use external reviews if provided, otherwise use hook reviews
  const reviews = externalReviews || hookReviews;
  
  // Use loading state hook for smooth UX with minimum skeleton display duration
  const displayLoading = useLoadingState(isLoading, 1000);

  const product = routeMatchedProduct;

  // Show loading skeleton
  if (displayLoading) {
    return <StoreProductDetailSkeleton />;
  }

  // Show error state
  if (error) {
    return (
      <div className="text-center py-20">
        <IconRenderer name="alert-circle" className="w-16 h-16 text-red-400 mx-auto mb-4" />
        <h2 className="text-2xl font-bold text-slate-600 mb-2">Failed to Load Product</h2>
        <p className="text-slate-500 text-sm mb-6">
          {getFriendlyErrorMessage(error, 'An error occurred while loading the product details.')}
        </p>
        <button
          onClick={onRetry}
          className="btn-primary inline-flex items-center gap-2 mr-3"
        >
          <IconRenderer name="refresh-cw" className="w-4 h-4" />
          Retry
        </button>
        <button
          onClick={() => navigate('/store')}
          className="btn-secondary"
        >
          Back to Store
        </button>
      </div>
    );
  }

  // Show product not found only after loading is complete
  if (!product) {
    return (
      <div className="text-center py-20">
        <IconRenderer name="package-x" className="w-16 h-16 text-slate-300 mx-auto mb-4" />
        <h2 className="text-2xl font-bold text-slate-600 mb-2">Product Not Found</h2>
        <p className="text-slate-500 text-sm mb-6">
          The product you're looking for doesn't exist or has been removed.
        </p>
        <button
          onClick={() => navigate('/store')}
          className="btn-primary"
        >
          Back to Store
        </button>
      </div>
    );
  }

  const productReviews = reviews.filter(r => r.productId === productId);
  const allImages = product.images && product.images.length > 0 ? product.images : [];

  const seoDescription = `${product.shortDescription}. Price: ₹${product.discountedPrice || product.price}. ${productReviews.length} customer reviews.`;

  const isVirtual = product.productType === 'virtual';
  const isBuyLocked = isVirtual && !user;

  const checkoutTargetWithQty = `/store/${categoryId}/${productId}/checkout?qty=${quantity}`;
  const productCanonicalUrl = `https://b.indiacybercafe.com/store/${product.category}/${productUrlSlug(product)}`;

  const handleLoginToBuy = () => {
    const existing = loadCheckoutDraft(productId);
    saveCheckoutDraft(productId, { ...(existing || {}), quantity });
    navigate(`/login?redirect=${encodeURIComponent(checkoutTargetWithQty)}`);
  };

  const handleBuyNow = () => {
    if (isBuyLocked) {
      handleLoginToBuy();
      return;
    }
    const existing = loadCheckoutDraft(productId);
    saveCheckoutDraft(productId, { ...(existing || {}), quantity });
    navigate(checkoutTargetWithQty, {
      state: { quantity }
    });
  };

  return (
    <div className="space-y-6 sm:space-y-10">
      <SEO
        title={product.seoTitle && product.seoTitle.trim().length >= 60 ? truncateAtWord(product.seoTitle, 57) : (product.seoTitle || product.name)}
        description={buildSeoDescription(
          product.seoDescription || product.shortDescription || product.name,
          `Price ₹${product.discountedPrice || product.price} at India Cyber Cafe Store`,
          'Secure UPI/card payment and fast delivery across India'
        )}
        url={productCanonicalUrl}
        keywords={product.seoKeywords || `${product.name}, buy online, ${product.category}`}
        image={product.images?.[0] || "https://indiacybercafe.com/wp-content/uploads/2026/02/icc-logo-bgremoved.png"}
        ogType="product"
        structuredData={{
          "@context": "https://schema.org",
          "@type": "Product",
          "name": product.name,
          "description": product.longDescription,
          "image": product.images || [],
          "brand": {
            "@type": "Brand",
            "name": "India Cyber Cafe"
          },
          "offers": {
            "@type": "Offer",
            "url": productCanonicalUrl,
            "priceCurrency": "INR",
            "price": (product.discountedPrice || product.price).toString(),
            "availability": product.inStock ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
            "inventoryLevel": product.inStock ? "10+" : "0"
          },
          "aggregateRating": product.ratings?.count > 0 ? {
            "@type": "AggregateRating",
            "ratingValue": product.ratings.average.toString(),
            "reviewCount": product.ratings.count
          } : undefined,
          "review": productReviews.slice(0, 5).map(r => ({
            "@type": "Review",
            "author": {
              "@type": "Person",
              "name": r.userName
            },
            "reviewRating": {
              "@type": "Rating",
              "ratingValue": r.rating
            },
            "reviewBody": r.text
          }))
        }}
      />

      {/* Top Action Bar */}
      <div className="flex items-center justify-between gap-3">
        <button
          onClick={() => navigate('/store')}
          className="flex items-center gap-2 text-primary font-semibold hover:gap-3 transition-all"
        >
          <IconRenderer name="arrow-left" className="w-4 h-4" />
          Back to Store
        </button>

        <ShareButton
          data={getProductShareData(product)}
          label="Share Product"
          variant="outline"
          size="sm"
        />
      </div>

      {/* Product Details Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 sm:gap-10">
        {/* Image Section */}
        <div className="space-y-4">
          {/* Main Image */}
          <div className="aspect-square rounded-2xl overflow-hidden bg-slate-100 border border-slate-200">
            <img
              src={allImages[selectedImageIndex]}
              alt={product.name}
              className="w-full h-full object-cover"
            />
          </div>

          {/* Gallery Thumbnails */}
          {allImages.length > 1 && (
            <div className="flex gap-3 overflow-x-auto pb-2">
              {allImages.map((img, idx) => (
                <button
                  key={idx}
                  onClick={() => setSelectedImageIndex(idx)}
                  className={`w-16 h-16 sm:w-20 sm:h-20 rounded-lg overflow-hidden border-2 transition-all flex-shrink-0 ${
                    selectedImageIndex === idx ? 'border-primary' : 'border-slate-200 opacity-60 hover:opacity-100'
                  }`}
                >
                  <img src={img} alt={`Gallery ${idx + 1}`} className="w-full h-full object-cover" />
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Product Info Section */}
        <div className="space-y-4 sm:space-y-6">
          {/* Category & Title */}
          <div>
            <p className="text-primary text-xs sm:text-sm font-semibold uppercase tracking-wider mb-2">
              {(product.name || '').split(' ')[0]}
            </p>
            <h1 className="text-2xl sm:text-3xl lg:text-4xl font-bold text-navy mb-2">
              {product.name || 'Product'}
            </h1>
            <p className="text-slate-600 text-sm sm:text-base">
              {product.shortDescription || ''}
            </p>
          </div>

          {/* Rating & Reviews */}
          {product.ratings && (
            <div className="flex items-center gap-4 pb-4 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <div className="flex text-yellow-400">
                  {[...Array(5)].map((_, i) => (
                    <span key={i} className="text-xl">
                      {i < Math.round(product.ratings!.average) ? '★' : '☆'}
                    </span>
                  ))}
                </div>
                <span className="text-sm font-semibold text-navy">
                  {product.ratings.average.toFixed(1)}/5.0
                </span>
              </div>
              <span className="text-slate-500 text-sm">
                ({productReviews.length} reviews)
              </span>
            </div>
          )}

          {/* Price */}
          <div className="space-y-2">
            <div className="flex items-center gap-3">
              <span className="text-3xl sm:text-4xl font-bold text-navy">
                ₹{product.discountedPrice || product.price}
              </span>
              {product.discountedPrice && (
                <>
                  <span className="text-xl sm:text-2xl text-slate-400 line-through">
                    ₹{product.price}
                  </span>
                  <span className="bg-red-100 text-red-700 px-2 sm:px-3 py-1 rounded-lg text-xs sm:text-sm font-bold">
                    {Math.round(((product.price - product.discountedPrice) / product.price) * 100)}% OFF
                  </span>
                </>
              )}
            </div>
            {product.productType !== 'virtual' && product.deliveryCharges !== undefined && (
              <p className="text-slate-600 text-xs sm:text-sm">
                Delivery charges: ₹{product.deliveryCharges}
              </p>
            )}
          </div>

          {/* Turnaround Time */}
          {product.productType === 'virtual' ? (
            <div className="flex items-center gap-2 text-sm font-semibold text-green-700">
              <IconRenderer name="download" className="w-4 h-4" />
              <span>Digital download available after successful payment</span>
            </div>
          ) : product.turnaroundTime ? (
            <div className="flex items-center gap-2 text-slate-600 text-sm">
              <IconRenderer name="clock" className="w-4 h-4 text-primary" />
              <span>Turnaround time: {product.turnaroundTime}</span>
            </div>
          ) : null}

          {/* Stock Status */}
          <div className={`inline-block px-3 sm:px-4 py-2 rounded-lg font-semibold text-sm ${
            product.inStock
              ? 'bg-green-100 text-green-700'
              : 'bg-red-100 text-red-700'
          }`}>
            {product.inStock ? '✓ In Stock' : '✗ Out of Stock'}
          </div>

          {/* Custom Image Info */}
          {product.requiresCustomImage && (
            <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
              <p className="text-xs sm:text-sm font-semibold text-blue-900 mb-1">
                📸 Custom Image Required
              </p>
              <p className="text-xs sm:text-sm text-blue-800">
                {product.customImageInstructions || 'You can upload your custom image during checkout'}
              </p>
            </div>
          )}

          {/* Quantity & Buy */}
          <div className="space-y-3 sm:space-y-4 pt-4">
            <div className="flex items-center gap-3">
              <label className="text-sm font-semibold text-slate-700">Quantity:</label>
              <div className="flex items-center border border-slate-300 rounded-lg">
                <button
                  onClick={() => setQuantity(Math.max(1, quantity - 1))}
                  className="px-3 py-2 hover:bg-slate-100 transition-colors"
                >
                  −
                </button>
                <input
                  type="number"
                  value={quantity}
                  onChange={e => setQuantity(Math.max(1, parseInt(e.target.value) || 1))}
                  className="w-12 text-center py-2 border-l border-r border-slate-300 focus:outline-none"
                  min="1"
                />
                <button
                  onClick={() => setQuantity(quantity + 1)}
                  className="px-3 py-2 hover:bg-slate-100 transition-colors"
                >
                  +
                </button>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              {isBuyLocked ? (
                <button
                  type="button"
                  disabled
                  aria-disabled="true"
                  data-testid="virtual-buy-locked-btn"
                  className="flex-1 btn-primary py-3 sm:py-4 text-base sm:text-lg font-bold opacity-60 cursor-not-allowed flex items-center justify-center gap-2"
                >
                  <IconRenderer name="lock" className="w-5 h-5 shrink-0" />
                  <span>{authLoading ? 'Checking Login...' : 'Login Required to Buy'}</span>
                </button>
              ) : (
                <button
                  onClick={handleBuyNow}
                  disabled={!product.inStock}
                  className="flex-1 btn-primary py-3 sm:py-4 text-base sm:text-lg font-bold disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  🛒 Buy Now
                </button>
              )}
              <ShareButton
                data={getProductShareData(product)}
                label="Share"
                variant="outline"
                size="lg"
                className="py-3 sm:py-4 px-6 justify-center"
              />
            </div>

            {isBuyLocked && !authLoading && (
              <div
                data-testid="virtual-product-login-notice"
                className="p-4 bg-linear-to-r from-navy/5 via-primary/5 to-navy/5 border border-primary/25 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <IconRenderer name="lock" className="w-4 h-4 text-primary shrink-0 mt-0.5" />
                  <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                    Please <span className="font-semibold text-navy">login to your account</span> to unlock purchase and secure buyer-only digital download. Your product &amp; quantity will be preserved.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleLoginToBuy}
                  data-testid="virtual-product-login-btn"
                  className="btn-primary px-4 py-2 text-xs sm:text-sm font-bold whitespace-nowrap shrink-0 flex items-center justify-center gap-2"
                >
                  <IconRenderer name="user" className="w-4 h-4 shrink-0" />
                  <span>Login to Buy</span>
                </button>
              </div>
            )}
          </div>

          {/* Features */}
          <div className="grid grid-cols-2 gap-3 pt-4 border-t border-slate-200">
            <div className="flex items-center gap-2">
              <IconRenderer name="shield-check" className="w-4 h-4 text-primary" />
              <span className="text-xs sm:text-sm text-slate-600">Quality Assured</span>
            </div>
            <div className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className="w-4 h-4 bg-primary"
                style={{ WebkitMaskImage: 'url(/icons/bi--rocket-takeoff.svg)', maskImage: 'url(/icons/bi--rocket-takeoff.svg)', WebkitMaskRepeat: 'no-repeat', maskRepeat: 'no-repeat', WebkitMaskPosition: 'center', maskPosition: 'center', WebkitMaskSize: 'contain', maskSize: 'contain' }}
              />
              <span className="text-xs sm:text-sm text-slate-600">{product.productType === 'virtual' ? 'Instant Download' : 'Fast Delivery'}</span>
            </div>
            <div className="flex items-center gap-2">
              <IconRenderer name="headset" className="w-4 h-4 text-primary" />
              <span className="text-xs sm:text-sm text-slate-600">24/7 Support</span>
            </div>
            <div className="flex items-center gap-2">
              <IconRenderer name="check-circle" className="w-4 h-4 text-primary" />
              <span className="text-xs sm:text-sm text-slate-600">Satisfaction</span>
            </div>
          </div>
        </div>
      </div>

      {/* Description Tabs */}
      <div className="space-y-6 border-t-2 border-slate-200 pt-8 sm:pt-10">
        <div className="space-y-4">
          <h2 className="text-xl sm:text-2xl font-bold text-navy">Product Description</h2>
          <p className="text-slate-600 text-sm sm:text-base leading-relaxed whitespace-pre-wrap">
            {product.longDescription}
          </p>
        </div>
      </div>

      {/* Reviews Section */}
      <ReviewSection
        reviews={productReviews}
        productId={productId}
        user={user}
        onAddReview={onAddReview}
      />
    </div>
  );
}
