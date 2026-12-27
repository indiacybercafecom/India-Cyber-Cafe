import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Service } from '../types';
import { IconRenderer } from '../components/Icons';
import { secureUrl } from '../utils/secureUrl';
import { SEO } from '../components/SEO';
import { ShareButton } from '../components/ShareButton';
import { getServiceShareData } from '../utils/shareUtils';

interface ServicesProps {
  services: Service[];
}

export function Services({ services }: ServicesProps) {
  const navigate = useNavigate();
  // Search is mirrored to ?q= so Back (header or browser) returns to the same filtered list.
  const [searchParams, setSearchParams] = useSearchParams();
  const [searchTerm, setSearchTermState] = useState(() => searchParams.get('q') || '');
  const setSearchTerm = (value: string) => {
    setSearchTermState(value);
    const next = new URLSearchParams(searchParams);
    if (value.trim()) next.set('q', value);
    else next.delete('q');
    setSearchParams(next, { replace: true, preventScrollReset: true });
  };

  const filteredServices = services.filter(s => 
    (s.name || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
    (s.description || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
    (s.subservices || []).some(ss => (ss.name || '').toLowerCase().includes(searchTerm.toLowerCase()))
  );

  return (
    <div className="space-y-6 sm:space-y-10">
      <SEO 
        title="All Digital Services & CSC Online Applications"
        description={`Browse ${services.length} digital services. Apply for government documents, online forms, pan, aadhaar, passport and more at India Cyber Cafe.`}
        url="https://b.indiacybercafe.com/services"
        keywords="Digital Services, Government Documents, Online Application, Pan Card, Aadhaar, Passport, CSC Services"
        ogType="website"
        structuredData={{
          "@context": "https://schema.org",
          "@type": "BreadcrumbList",
          "itemListElement": [
            {
              "@type": "ListItem",
              "position": 1,
              "name": "Home",
              "item": "https://b.indiacybercafe.com"
            },
            {
              "@type": "ListItem",
              "position": 2,
              "name": "Services",
              "item": "https://b.indiacybercafe.com/services"
            }
          ]
        }}
      />
      <div className="text-center space-y-1 sm:space-y-2 md:space-y-3 px-2 sm:px-4">
        <h2 className="text-lg sm:text-2xl md:text-4xl font-bold text-navy line-clamp-2">Select Service</h2>
        <p className="text-xs md:text-base text-slate-500">Choose the service you want</p>
      </div>

      <div className="max-w-xl mx-auto relative px-2 sm:px-4">
        <IconRenderer name="search" className="absolute left-4 sm:left-6 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4 sm:w-5 sm:h-5" />
        <input 
          type="text" 
          placeholder="Search services..." 
          className="input-field pl-9 sm:pl-12"
          value={searchTerm}
          onChange={e => setSearchTerm(e.target.value)}
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-6 lg:gap-8">
        {filteredServices.map(service => (
          <div 
            key={service.id} 
            className="card group cursor-pointer relative"
            onClick={() => navigate(`/services/${service.id}`)}
          >
            <div className="absolute top-3 right-3 z-10">
              <ShareButton 
                data={getServiceShareData(service)} 
                variant="card-icon" 
                title={`Share ${service.name}`} 
              />
            </div>
            <div className={`flex items-center justify-center mx-auto mb-3 sm:mb-4 md:mb-6 transition ${
              service.iconType === 'url' && service.icon
                ? 'w-full aspect-[7/4] bg-slate-100 rounded-xl sm:rounded-2xl border border-slate-200 overflow-hidden'
                : 'w-12 h-12 sm:w-16 sm:h-16 bg-primary/10 rounded-full group-hover:rotate-12 active:rotate-12 overflow-hidden'
            }`}>
              {service.iconType === 'url' && service.icon ? (
                (service.icon || '').toLowerCase().endsWith('.mp4') ? (
                  <video src={secureUrl(service.icon)} className="w-full h-full object-contain" muted autoPlay loop playsInline />
                ) : (
                  <img src={secureUrl(service.icon)} alt={service.name || 'Service'} className="w-full h-full object-contain" />
                )
              ) : (
                <IconRenderer name={service.icon || 'layers'} className="w-5 h-5 sm:w-8 sm:h-8 text-navy group-hover:text-primary active:text-primary transition" />
              )}
            </div>
            <h3 className="text-base sm:text-lg font-bold text-navy mb-1 sm:mb-2 line-clamp-2">{service.name}</h3>
            <p className="text-slate-500 text-xs sm:text-sm line-clamp-2">{service.description}</p>
          </div>
        ))}
      </div>

      {filteredServices.length === 0 && (
        <div className="text-center py-12 sm:py-16 md:py-20 bg-white rounded-2xl sm:rounded-2xl shadow-sm border-2 border-dashed border-slate-200 mx-2 sm:mx-4">
          <IconRenderer name="search" className="w-8 h-8 sm:w-10 sm:h-10 md:w-12 md:h-12 text-slate-300 mx-auto mb-3 sm:mb-4" />
          <p className="text-xs sm:text-sm md:text-base text-slate-500 font-medium">No services found matching your search.</p>
        </div>
      )}
    </div>
  );
}
