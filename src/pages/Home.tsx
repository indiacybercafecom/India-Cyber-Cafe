import { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { IconRenderer } from '../components/Icons';
import { Service, Product } from '../types';
import { ServiceSkeleton } from '../components/Skeleton';
import { SEO } from '../components/SEO';
import { CallbackModal } from '../components/CallbackModal';
import { DotLottieReact, setWasmUrl } from '@lottiefiles/dotlottie-react';
import type { DotLottie } from '@lottiefiles/dotlottie-react';
import { secureUrl } from '../utils/secureUrl';
import { consentService } from '../services/consentService';
import { productUrlSlug, buildLocalBusinessStructuredData } from '../utils/seoContent';

setWasmUrl('/lottie/dotlottie-player.wasm');

interface HomeProps {
  onNavigate: (page: string) => void;
  services: Service[];
  products?: Product[];
  onSelectService: (service: Service) => void;
  loading?: boolean;
}

export function Home({ onNavigate, services, products = [], onSelectService, loading }: HomeProps) {
  const navigate = useNavigate();
  const [searchTerm, setSearchTerm] = useState('');
  const [isCallbackModalOpen, setIsCallbackModalOpen] = useState(false);
  const [dotLottie, setDotLottie] = useState<DotLottie | null>(null);
  const [isAnimationLoading, setIsAnimationLoading] = useState(true);

  useEffect(() => {
    if (!dotLottie) return;

    const handleAnimationReady = () => setIsAnimationLoading(false);
    dotLottie.addEventListener('load', handleAnimationReady);
    dotLottie.addEventListener('loadError', handleAnimationReady);

    return () => {
      dotLottie.removeEventListener('load', handleAnimationReady);
      dotLottie.removeEventListener('loadError', handleAnimationReady);
    };
  }, [dotLottie]);

  // Show callback modal 2 seconds after mount, but never on top of the
  // cookie banner: wait until the visitor has answered it.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (timer) return;
      timer = setTimeout(() => setIsCallbackModalOpen(true), 2000);
    };
    if (consentService.hasResponded()) {
      schedule();
      return () => { if (timer) clearTimeout(timer); };
    }
    const unsubscribe = consentService.subscribe(() => schedule());
    return () => {
      unsubscribe();
      if (timer) clearTimeout(timer);
    };
  }, []);

  // Get popular products (in stock, filtered)
  const popularProducts = products
    .filter(p => p.inStock)
    .sort((a, b) => (b.ratings?.count || 0) - (a.ratings?.count || 0))
    .slice(0, 3);

  const filteredServices = services.filter(s => 
    (s.name || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
    (s.description || '').toLowerCase().includes(searchTerm.toLowerCase())
  ).slice(0, 3);

  return (
    <div className="space-y-12 sm:space-y-16">
      <CallbackModal 
        isOpen={isCallbackModalOpen} 
        onClose={() => setIsCallbackModalOpen(false)} 
      />
      
      <SEO 
        title="India Cyber Cafe - Digital Seva Simplified | CSC, Online Services"
        description={`Apply for Government Services, Jobs & Documents online with India's trusted digital partner. ${services.length} services available. Fast, secure, and reliable digital solutions.`}
        keywords="Digital Seva, CSC Services, Online Application, Government Services, Pan Card, Aadhaar, Passport, Cyber Cafe, Digital India"
        ogType="website"
        structuredData={[buildLocalBusinessStructuredData(), {
          "@context": "https://schema.org",
          "@type": "WebSite",
          "name": "India Cyber Cafe",
          "url": "https://b.indiacybercafe.com",
          "potentialAction": {
            "@type": "SearchAction",
            "target": {
              "@type": "EntryPoint",
              "urlTemplate": "https://b.indiacybercafe.com/services?search={search_term_string}"
            },
            "query-input": "required name=search_term_string"
          }
        }]}
      />
      {/* Hero Section */}
      <section className="bg-white px-6 py-8 sm:px-10 sm:py-12 lg:px-12 rounded-3xl flex flex-col md:flex-row items-center justify-between gap-8 md:gap-12 border border-line">
        <div className="flex-1 space-y-4 sm:space-y-6 text-center md:text-left">
          <h1 className="text-[32px] leading-10 sm:text-[40px] sm:leading-[48px] font-bold text-navy">
            India Cyber Cafe <br />
            <span className="text-ink-strong underline decoration-primary decoration-4 underline-offset-[10px]">Digital Seva Simplified</span>
          </h1>
          <p className="text-base text-ink-muted max-w-md mx-auto md:mx-0">
            Apply for Government Services, Jobs & Documents online with India's trusted digital partner.
          </p>
          <div className="flex flex-col sm:flex-row flex-wrap gap-3 justify-center md:justify-start pt-2">
            <Link to="/services" className="btn-primary w-full sm:w-auto sm:px-8">Apply now</Link>
            <Link to="/track" className="btn-outline w-full sm:w-auto sm:px-8">Track status</Link>
          </div>
        </div>
        <div className="hidden md:flex items-center justify-center shrink-0 h-[300px] lg:h-[300px]">
          <div className="relative w-full h-full flex items-center justify-center">
            {isAnimationLoading && (
              <div className="absolute inset-0 flex items-center justify-center" aria-hidden="true">
                <div className="w-40 h-40 rounded-2xl bg-surface-muted"></div>
              </div>
            )}
            <DotLottieReact
              src="/hero-animation.lottie"
              style={{ width: '300px', height: '300px' }}
              autoplay
              loop
              dotLottieRefCallback={setDotLottie}
            />
          </div>
        </div>
      </section>

      {/* Stats Section */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4" aria-label="India Cyber Cafe in numbers">
        {[
          { icon: 'users', count: '12645+', label: 'Active Users' },
            { videoUrl: 'https://cdn-icons-mp4.freepik.com/512/18997/18997679.mp4', count: '88468+', label: 'Applications' },
            { videoUrl: 'https://cdn-icons-mp4.freepik.com/512/15370/15370738.mp4', count: '24/7', label: 'Support' },
          { icon: 'star', count: '4.9/5', label: 'Rating' },
        ].map((stat, i) => (
          <div key={i} className="bg-white px-4 py-4 sm:px-6 sm:py-5 rounded-2xl border border-line">
            <p className="text-sm text-ink-muted">{stat.label}</p>
            <p className="mt-1 text-2xl sm:text-[32px] sm:leading-10 font-semibold text-navy tabular">{stat.count}</p>
          </div>
        ))}
      </section>

      {/* Popular Services Section */}
      <section className="space-y-6 sm:space-y-8">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <h2 className="text-2xl leading-8 font-semibold text-navy">Popular services</h2>
          <div className="w-full md:max-w-sm relative">
            <IconRenderer name="search" className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" />
            <input 
              type="text" 
              placeholder="Search services" 
              aria-label="Search services"
              className="input-field pl-12"
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
            />
          </div>
        </div>

        {loading && services.length === 0 ? (
          <ServiceSkeleton />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6">
            {filteredServices.map(service => (
              <Link 
                key={service.id} 
                to={`/services/${service.id}`}
                className="card group cursor-pointer p-4 sm:p-6 block"
              >
                <div className={`flex items-center justify-center mx-auto mb-3 sm:mb-4 transition ${
                  service.iconType === 'url' && service.icon
                    ? 'w-full aspect-[7/4] bg-slate-100 rounded-xl border border-slate-200 overflow-hidden'
                    : 'w-12 h-12 sm:w-14 sm:h-14 bg-surface-muted rounded-xl overflow-hidden'
                }`}>
                  {service.iconType === 'url' && service.icon ? (
                    (service.icon || '').toLowerCase().endsWith('.mp4') ? (
                      <video src={secureUrl(service.icon)} className="w-full h-full object-contain" muted autoPlay loop playsInline />
                    ) : (
                      <img src={secureUrl(service.icon)} alt={service.name || 'Service'} className="w-full h-full object-contain" />
                    )
                  ) : (
                    <IconRenderer name={service.icon || 'layers'} className="w-6 h-6 text-navy" />
                  )}
                </div>
                <h3 className="text-lg leading-7 font-semibold text-navy mb-1">{service.name || 'Service'}</h3>
                <p className="text-ink-muted text-sm line-clamp-2">{service.description || ''}</p>
              </Link>
            ))}
            {filteredServices.length === 0 && searchTerm && (
              <div className="col-span-full p-10 text-center text-ink-muted">No services match "{searchTerm}"</div>
            )}
          </div>
        )}

        <div className="text-center">
          <Link to="/services" className="btn-outline">View all services</Link>
        </div>
      </section>

      {/* Features Section */}
      <section className="space-y-6">
        <h2 className="text-2xl leading-8 font-semibold text-navy">Why people choose us</h2>
        <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 rounded-2xl border border-line bg-white divide-y divide-line sm:divide-y-0 sm:gap-px sm:bg-line overflow-hidden">
          {[
            { icon: 'shield-check', title: '100% Secure', desc: 'Encrypted & protected data' },
            { iconUrl: '/icons/bi--rocket-takeoff.svg', title: 'Lightning Fast', desc: 'Instant processing' },
            { icon: 'smartphone', title: 'Mobile Friendly', desc: 'Access anywhere' },
            { iconUrl: '/icons/bx--support.svg', title: 'Expert Support', desc: '24/7 Professional help' },
            { icon: 'check-circle', title: 'Easy Process', desc: 'Simple steps' },
            { icon: 'clock', title: 'Real-time Updates', desc: 'Instant notifications' },
          ].map((feature, i) => (
            <li key={i} className="flex items-start gap-4 bg-white p-4 sm:p-6">
              <div className="w-10 h-10 shrink-0 bg-surface-muted rounded-xl flex items-center justify-center">
                {feature.iconUrl ? (
                  <span
                    aria-hidden="true"
                    className="w-5 h-5 bg-navy"
                    style={{ WebkitMaskImage: `url(${feature.iconUrl})`, maskImage: `url(${feature.iconUrl})`, WebkitMaskRepeat: 'no-repeat', maskRepeat: 'no-repeat', WebkitMaskPosition: 'center', maskPosition: 'center', WebkitMaskSize: 'contain', maskSize: 'contain' }}
                  />
                ) : (
                  <IconRenderer name={feature.icon || 'layers'} className="w-5 h-5 text-navy" />
                )}
              </div>
              <div>
                <h3 className="text-base font-semibold text-ink-strong">{feature.title}</h3>
                <p className="mt-1 text-sm text-ink-muted">{feature.desc}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      {/* Popular Products Section */}
      <section className="space-y-6 sm:space-y-8">
        <div className="space-y-1">
          <h2 className="text-2xl leading-8 font-semibold text-navy">Popular products</h2>
          <p className="text-sm text-ink-muted">Prints and services with custom options</p>
        </div>

        {popularProducts.length > 0 ? (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-6">
              {popularProducts.map(product => (
                <Link
                  key={product.id}
                  to={`/store/${product.category}/${productUrlSlug(product)}`}
                  className="group cursor-pointer bg-white rounded-2xl overflow-hidden border border-line hover:border-line-strong hover:shadow-md transition block"
                >
                  {/* Image Container */}
                  <div className="relative aspect-square overflow-hidden bg-slate-100">
                    <img
                      src={secureUrl(product.images[0])}
                      alt={product.name}
                      className="w-full h-full object-cover"
                    />
                    {product.discountedPrice && (
                      <div className="absolute top-2 right-2 badge bg-status-danger-bg text-status-danger">
                        {Math.round(((product.price - product.discountedPrice) / product.price) * 100)}% OFF
                      </div>
                    )}
                  </div>

                  {/* Content */}
                  <div className="p-3 sm:p-4">
                    {/* Name */}
                    <h3 className="text-sm sm:text-base font-semibold text-navy mb-1 line-clamp-2">
                      {product.name}
                    </h3>

                    {/* Description */}
                    <p className="text-xs sm:text-sm text-ink-muted mb-2 line-clamp-1">
                      {product.shortDescription}
                    </p>

                    {/* Rating */}
                    {product.ratings && product.ratings.count > 0 && (
                      <div className="flex items-center gap-1 mb-2 sm:mb-3">
                        <div className="flex text-amber-500" aria-hidden="true">
                          {[...Array(5)].map((_, i) => (
                            <span key={i} className="text-xs">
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
                    <div className="flex items-center gap-2">
                      <span className="text-sm sm:text-base font-semibold text-ink-strong tabular">
                        ₹{product.discountedPrice || product.price}
                      </span>
                      {product.discountedPrice && (
                        <span className="text-xs text-slate-400 line-through">
                          ₹{product.price}
                        </span>
                      )}
                    </div>
                  </div>
                </Link>
              ))}
            </div>

            <div className="text-center">
              <Link to="/store" className="btn-outline">
                Explore store
              </Link>
            </div>
          </>
        ) : (
          <div className="bg-white rounded-2xl p-12 sm:p-16 text-center border border-slate-200">
            <div className="w-16 h-16 bg-slate-100 rounded-2xl flex items-center justify-center mx-auto mb-4">
              <svg className="w-8 h-8 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z" />
              </svg>
            </div>
            <h3 className="text-lg font-semibold text-navy mb-2">No products yet</h3>
            <p className="text-sm text-ink-muted mb-6">Products will appear here once the store is stocked.</p>
            <Link to="/store" className="btn-outline">
              View store
            </Link>
          </div>
        )}
      </section>

      {/* How It Works */}
      <section className="space-y-6">
        <h2 className="text-2xl leading-8 font-semibold text-navy">How it works</h2>
        <ol className="grid grid-cols-1 sm:grid-cols-5 gap-3 sm:gap-4">
          {[
            { num: 1, icon: 'user-plus', title: 'Register', desc: 'Account' },
            { num: 2, iconUrl: '/icons/grommet-icons--select.svg', title: 'Select', desc: 'Service' },
            { num: 3, icon: 'user-pen', title: 'Fill', desc: 'Info' },
            { num: 4, icon: 'paper-plane', title: 'Submit', desc: 'Apply' },
            { num: 5, icon: 'eye', title: 'Track', desc: 'Status' },
          ].map((step) => (
            <li key={step.num} className="flex sm:flex-col items-center sm:items-start gap-3 rounded-2xl border border-line bg-white p-4">
              <span className="w-8 h-8 shrink-0 rounded-full border border-navy text-navy text-sm font-semibold flex items-center justify-center tabular">
                {step.num}
              </span>
              <div>
                <h3 className="text-base font-semibold text-ink-strong">{step.title}</h3>
                <p className="text-sm text-ink-muted">{step.desc}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      {/* Forms & Documents CTA */}
      <section className="rounded-2xl border border-line bg-white px-6 py-6 sm:px-8">
        <div className="flex flex-col items-center justify-between gap-6 text-center md:flex-row md:text-left">
          <div className="max-w-3xl">
            <h2 className="text-lg font-semibold text-navy">Forms & Documents</h2>
            <p className="mt-1 text-sm text-ink-muted sm:text-base">
              If you need any forms or documents, visit our Forms & Documents page.
            </p>
          </div>
          <Link to="/forms-documents" className="btn-outline whitespace-nowrap">
            View forms and documents
          </Link>
        </div>
      </section>
    </div>
  );
}
