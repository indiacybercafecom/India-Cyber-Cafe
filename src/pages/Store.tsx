import { useState, useMemo, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { IconRenderer } from '../components/Icons';
import { SelectDropdown } from '../components/SelectDropdown';
import { Product, ProductCategory } from '../types';
import { secureUrl } from '../utils/secureUrl';
import { SEO } from '../components/SEO';
import { StoreSkeleton } from '../components/Skeleton';
import { ShareButton } from '../components/ShareButton';
import { getProductShareData } from '../utils/shareUtils';
import { useLoadingState } from '../hooks/useLoadingState';
import { getFriendlyErrorMessage } from '../utils/errorHandler';
import { buildStoreCategoryDescription, productUrlSlug } from '../utils/seoContent';
import { NotFound } from './NotFound';

interface StoreProps {
  products: Product[];
  categories: ProductCategory[];
  isLoading?: boolean;
  error?: Error | null;
  onRetry?: () => void;
  onSelectProduct?: (product: Product) => void;
}

export function Store({ products, categories, isLoading = false, error = null, onRetry, onSelectProduct }: StoreProps) {
  const navigate = useNavigate();
  const { categoryId: routeCategoryId } = useParams<{ categoryId?: string }>();
  // /store/:categoryId is a real, indexable category page (e.g. /store/t-shirts)
  const routeCategory = routeCategoryId
    ? categories.find(cat => cat.id === routeCategoryId) ||
      categories.find(cat => cat.id.toLowerCase() === routeCategoryId.toLowerCase())
    : undefined;
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>(routeCategory?.id || 'all');

  useEffect(() => {
    setSelectedCategory(routeCategory?.id || 'all');
  }, [routeCategory?.id]);

  const selectCategory = (categoryId: string) => {
    setSelectedCategory(categoryId);
    navigate(categoryId === 'all' ? '/store' : `/store/${categoryId}`);
  };
  const [sortBy, setSortBy] = useState<'name' | 'price-low' | 'price-high' | 'newest'>('name');
  
  // Use loading state hook for smooth UX with minimum skeleton display duration
  // Show loading state if products are still loading
  const displayLoading = useLoadingState(isLoading, 1000);

  // Filter and sort products
  const filteredProducts = useMemo(() => {
    let filtered = products.filter(p => {
      const matchesSearch = (p.name || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
        (p.shortDescription || '').toLowerCase().includes(searchTerm.toLowerCase());
      const matchesCategory = selectedCategory === 'all' || p.category === selectedCategory;
      return matchesSearch && matchesCategory && p.inStock;
    });

    // Sort
    switch (sortBy) {
      case 'price-low':
        return filtered.sort((a, b) => (a.discountedPrice || a.price) - (b.discountedPrice || b.price));
      case 'price-high':
        return filtered.sort((a, b) => (b.discountedPrice || b.price) - (a.discountedPrice || a.price));
      case 'newest':
        return filtered.sort((a, b) => a.name.localeCompare(b.name));
      case 'name':
      default:
        return filtered.sort((a, b) => a.name.localeCompare(b.name));
    }
  }, [products, searchTerm, selectedCategory, sortBy]);

  const seoDescription = `Browse our collection of premium products. ${filteredProducts.length} products available. Fast delivery, custom printing support.`;
  const categoryIntro = routeCategory
    ? buildStoreCategoryDescription(routeCategory.name, routeCategory.description, filteredProducts.length)
    : '';

  // Unknown category slug: show the 404 page once data has loaded
  if (routeCategoryId && !routeCategory && !isLoading && !displayLoading && categories.length > 0) {
    return <NotFound />;
  }

  return (
    <div className="space-y-6 sm:space-y-10">
      <SEO
        noindex={Boolean(routeCategory) && !displayLoading && !products.some(p => p.category === routeCategory?.id && p.inStock)}
        title={routeCategory ? `Buy ${routeCategory.name} Online - ICC Store` : 'Online Store - PVC Smart Cards & Printing Products'}
        description={routeCategory ? categoryIntro : 'Shop custom printed t-shirts, PVC smart cards, biometric devices, medical books and engineering notes PDFs at India Cyber Cafe Store.'}
        url={routeCategory ? `https://b.indiacybercafe.com/store/${routeCategory.id}` : 'https://b.indiacybercafe.com/store'}
        keywords="shop online, custom products, digital products, printing services, india cyber cafe store"
        ogType="website"
        structuredData={{
          "@context": "https://schema.org",
          "@type": "CollectionPage",
          "name": "India Cyber Cafe Store",
          "description": "Online store with premium products and custom printing services",
          "url": "https://b.indiacybercafe.com/store",
          "mainEntity": {
            "@type": "ItemList",
            "name": "Available Products",
            "numberOfItems": products.length,
            "url": "https://b.indiacybercafe.com/store",
            "itemListElement": filteredProducts.slice(0, 10).map((product, index) => ({
              "@type": "ListItem",
              "position": index + 1,
              "url": `https://b.indiacybercafe.com/store/${product.category}/${productUrlSlug(product)}`,
              "name": product.name
            }))
          }
        }}
      />

      {/* Header */}
      <div className="text-center space-y-3 sm:space-y-4">
        <h1 className="text-3xl sm:text-4xl font-bold text-navy">{routeCategory ? routeCategory.name : 'Our Store'}</h1>
        <p className="text-sm sm:text-base text-slate-500">{routeCategory ? categoryIntro : 'Quality products with fast delivery & custom printing support'}</p>
      </div>

      {/* Search Bar */}
      <div className="max-w-2xl mx-auto relative">
        <IconRenderer name="search" className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4 sm:w-5 sm:h-5" />
        <input
          type="text"
          placeholder="Search products..."
          className="input-field pl-10 sm:pl-12 py-2.5 sm:py-3 w-full"
          value={searchTerm}
          onChange={e => setSearchTerm(e.target.value)}
        />
      </div>

      {/* Filters & Sort */}
      <div className="flex flex-col sm:flex-row gap-4 sm:gap-6">
        {/* Categories */}
        <div className="flex-1 overflow-x-auto pb-2">
          <div className="flex gap-2 sm:gap-3 min-w-auto">
            <button
              onClick={() => selectCategory('all')}
              className={`px-3 sm:px-4 py-1.5 sm:py-2 rounded-full whitespace-nowrap text-xs sm:text-sm font-medium transition ${
                selectedCategory === 'all'
                  ? 'bg-primary text-navy'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              All Products
            </button>
            {categories.map(cat => (
              <button
                key={cat.id}
                onClick={() => selectCategory(cat.id)}
                className={`inline-flex items-center gap-2 px-3 sm:px-4 py-1.5 sm:py-2 rounded-full whitespace-nowrap text-xs sm:text-sm font-medium transition ${
                  selectedCategory === cat.id
                    ? 'bg-primary text-navy'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {cat.image && (
                  <img
                    src={secureUrl(cat.image)}
                    alt=""
                    aria-hidden="true"
                    className="-ml-1 h-5 w-5 rounded-full object-cover sm:h-6 sm:w-6"
                    loading="lazy"
                    decoding="async"
                  />
                )}
                {cat.name}
              </button>
            ))}
          </div>
        </div>

        {/* Sort Dropdown */}
        <SelectDropdown
          value={sortBy}
          onChange={value => setSortBy(value as any)}
          containerClassName="w-auto"
          className="px-3 sm:px-4 py-2 bg-white border border-slate-200 rounded-lg text-xs sm:text-sm font-medium text-slate-700 focus:outline-none focus:border-primary"
          options={[
            { value: 'name', label: 'Sort: Name' },
            { value: 'price-low', label: 'Price: Low to High' },
            { value: 'price-high', label: 'Price: High to Low' },
            { value: 'newest', label: 'Newest First' },
          ]}
        />
      </div>

      {/* Results Count */}
      <div className="text-sm text-slate-500">
        {!displayLoading && filteredProducts.length > 0 && (
          <>
            Showing {filteredProducts.length} product{filteredProducts.length !== 1 ? 's' : ''}
          </>
        )}
      </div>

      {/* Loading State - Show skeleton loaders */}
      {displayLoading && (
        <StoreSkeleton />
      )}

      {/* Error State - Show when loading fails */}
      {!displayLoading && error && (
        <div className="text-center py-20">
          <IconRenderer name="alert-circle" className="w-16 h-16 text-red-400 mx-auto mb-4" />
          <h3 className="text-lg font-semibold text-slate-600 mb-2">Failed to Load Products</h3>
          <p className="text-slate-500 text-sm mb-6">
            {getFriendlyErrorMessage(error, 'An error occurred while loading products. Please try again.')}
          </p>
          <button
            onClick={onRetry}
            className="btn-primary inline-flex items-center gap-2"
          >
            <IconRenderer name="refresh-cw" className="w-4 h-4" />
            Retry
          </button>
        </div>
      )}

      {/* Empty State - Show only when loading is done and no products exist */}
      {!displayLoading && !error && filteredProducts.length === 0 && products.length === 0 && (
        <div className="text-center py-20">
          <IconRenderer name="inbox" className="w-16 h-16 text-slate-300 mx-auto mb-4" />
          <h3 className="text-lg font-semibold text-slate-600 mb-2">No Products Available</h3>
          <p className="text-slate-500 text-sm mb-6">
            We don't have any products in our store right now. Please check back soon
          </p>
          <button
            onClick={() => navigate('/')}
            className="btn-primary"
          >
            Back to Home
          </button>
        </div>
      )}

      {/* Filtered Empty State - Show when filters result in no products */}
      {!displayLoading && !error && filteredProducts.length === 0 && products.length > 0 && (
        <div className="text-center py-20">
          <IconRenderer name="search" className="w-16 h-16 text-slate-300 mx-auto mb-4" />
          <h3 className="text-lg font-semibold text-slate-600 mb-2">No Products Found</h3>
          <p className="text-slate-500 text-sm mb-6">
            Try adjusting your search or category filters to find what you're looking for.
          </p>
          <button
            onClick={() => {
              setSearchTerm('');
              setSelectedCategory('all');
            }}
            className="btn-primary"
          >
            Clear Filters
          </button>
        </div>
      )}

      {/* Products Grid - Show only when not loading and products exist */}
      {!displayLoading && !error && filteredProducts.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-5 lg:gap-6">
          {filteredProducts.map(product => (
            <div
              key={product.id}
              className="group cursor-pointer bg-white rounded-xl sm:rounded-2xl overflow-hidden border border-slate-200 hover:border-primary hover:shadow-lg transition"
              onClick={() => navigate(`/store/${product.category}/${productUrlSlug(product)}`)}
            >
              {/* Image Container */}
              <div className="relative aspect-square overflow-hidden bg-slate-100">
                <img
                  src={product.images[0]}
                  alt={product.name}
                  className="w-full h-full object-cover transition-transform duration-300"
                />
                {product.discountedPrice && (
                  <div className="absolute top-2 right-2 bg-red-500 text-white px-2 sm:px-3 py-1 rounded-full text-xs sm:text-sm font-bold">
                    {Math.round(((product.price - product.discountedPrice) / product.price) * 100)}% OFF
                  </div>
                )}
                {product.productType === 'virtual' && (
                  <div className="absolute bottom-2 left-2 bg-navy/90 text-white px-2 py-0.5 rounded-md text-xs font-semibold flex items-center gap-1">
                    <IconRenderer name="download" className="w-3 h-3" />
                    <span>Digital</span>
                  </div>
                )}
                <div className="absolute top-2 left-2 z-10">
                  <ShareButton
                    data={getProductShareData(product)}
                    variant="card-icon"
                    title={`Share ${product.name}`}
                  />
                </div>
              </div>

              {/* Content */}
              <div className="p-3 sm:p-4">
                {/* Category */}
                <p className="text-xs text-ink-muted font-medium capitalize mb-1 sm:mb-2">
                  {String(product.category || '').replace(/-/g, ' ')}
                </p>

                {/* Name */}
                <h3 className="text-xs sm:text-sm font-bold text-navy mb-1 sm:mb-2 line-clamp-2 group-hover:text-primary transition-colors">
                  {product.name}
                </h3>

                {/* Description */}
                <p className="text-xs text-slate-500 mb-2 sm:mb-3 line-clamp-2">
                  {product.shortDescription}
                </p>

                {/* Rating */}
                {product.ratings && product.ratings.count > 0 && (
                  <div className="flex items-center gap-1 mb-2 sm:mb-3">
                    <div className="flex text-yellow-400">
                      {[...Array(5)].map((_, i) => (
                        <span key={i} className="text-xs sm:text-sm">
                          {i < Math.round(product.ratings!.average) ? '★' : '☆'}
                        </span>
                      ))}
                    </div>
                    <span className="text-xs text-slate-500">
                      ({product.ratings.count})
                    </span>
                  </div>
                )}

                {/* Price */}
                <div className="flex items-center gap-2 mb-3">
                  <span className="text-xs sm:text-sm font-bold text-navy">
                    ₹{product.discountedPrice || product.price}
                  </span>
                  {product.discountedPrice && (
                    <span className="text-xs text-slate-400 line-through">
                      ₹{product.price}
                    </span>
                  )}
                </div>

                {/* CTA */}
                <button className="w-full btn-outline min-h-10 py-2 text-sm">
                  View details
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
