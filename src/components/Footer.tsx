import { useState } from 'react';
import { Link } from 'react-router-dom';
import { IconRenderer } from './Icons';
import { ConsentPreferencesModal } from './ConsentPreferencesModal';

export function Footer() {
  const [isPreferencesOpen, setIsPreferencesOpen] = useState(false);

  return (
    <footer className="bg-navy text-white pt-12 sm:pt-16 pb-8 px-4 sm:px-6 lg:px-8">
      <div className="max-w-[1200px] mx-auto grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-8 md:gap-12 mb-12">
        {/* Brand Section */}
        <div className="space-y-4 col-span-1 md:col-span-1">
          <img 
            src="https://indiacybercafe.com/wp-content/uploads/2026/02/icc-logo-bgremoved.png" 
            alt="India Cyber Cafe" 
            className="h-12 brightness-0 invert"
            referrerPolicy="no-referrer"
          />
          <p className="text-slate-300 text-sm leading-relaxed">
            India's most trusted digital service portal. We help you with government applications, cyber services, and digital solutions with speed and transparency.
          </p>
        </div>

        {/* Quick Links */}
        <div className="space-y-4">
          <h4 className="text-base font-semibold text-white">Quick Links</h4>
          <ul className="space-y-3 text-slate-300 text-sm">
            <li><Link to="/" className="hover:text-white hover:underline underline-offset-4 transition-colors">Home</Link></li>
            <li><Link to="/services" className="hover:text-white hover:underline underline-offset-4 transition-colors">All Services</Link></li>
            <li><Link to="/price-list" className="hover:text-white hover:underline underline-offset-4 transition-colors">Price List</Link></li>
            <li><Link to="/forms-documents" className="hover:text-white hover:underline underline-offset-4 transition-colors">Forms & Documents</Link></li>
            <li><Link to="/my-documents" className="hover:text-white hover:underline underline-offset-4 transition-colors">My Documents</Link></li>
            <li><Link to="/track" className="hover:text-white hover:underline underline-offset-4 transition-colors">Track Application</Link></li>
          </ul>
        </div>

        {/* Legal & Support */}
        <div className="space-y-4">
          <h4 className="text-base font-semibold text-white">Legal & Support</h4>
          <ul className="space-y-3 text-slate-300 text-sm">
            <li><Link to="/legal/terms" className="hover:text-white hover:underline underline-offset-4 transition-colors">Terms & Conditions</Link></li>
            <li><Link to="/legal/privacy" className="hover:text-white hover:underline underline-offset-4 transition-colors">Privacy Policy</Link></li>
            <li><Link to="/legal/refund" className="hover:text-white hover:underline underline-offset-4 transition-colors">Refund Policy</Link></li>
            <li><Link to="/privacy-request" className="hover:text-white hover:underline underline-offset-4 transition-colors">Grievance & Privacy Requests</Link></li>
            <li><Link to="/account/delete" className="hover:text-white hover:underline underline-offset-4 transition-colors">Delete My Data / Account</Link></li>
            <li><Link to="/legal/disclaimer" className="hover:text-white hover:underline underline-offset-4 transition-colors">Disclaimer</Link></li>
            <li><Link to="/legal/about" className="hover:text-white hover:underline underline-offset-4 transition-colors">About Us</Link></li>
            <li><Link to="/legal/contact" className="hover:text-white hover:underline underline-offset-4 transition-colors">Contact Us</Link></li>
            <li>
              <button
                type="button"
                onClick={() => setIsPreferencesOpen(true)}
                className="text-left hover:text-white hover:underline underline-offset-4 transition-colors cursor-pointer"
              >
                Cookie & Privacy Choices
              </button>
            </li>
          </ul>
        </div>

        {/* Contact Info */}
        <div className="space-y-4 min-w-0">
          <h4 className="text-base font-semibold text-white">Contact Us</h4>
          <ul className="space-y-4 text-slate-300 text-sm">
            <li className="flex items-start gap-3 min-w-0">
              <IconRenderer name="envelope" className="w-5 h-5 text-slate-300 shrink-0" />
              <a href="mailto:icc@indiacybercafe.com" className="hover:text-white hover:underline underline-offset-4 transition-colors break-all min-w-0">icc@indiacybercafe.com</a>
            </li>
            <li className="flex items-start gap-3">
              <IconRenderer name="phone" className="w-5 h-5 text-slate-300 shrink-0" />
              <a href="tel:+919203251821" className="hover:text-white hover:underline underline-offset-4 transition-colors">+91 9203251821</a>
            </li>
            <li className="flex items-start gap-3">
              <IconRenderer name="location-dot" className="w-5 h-5 text-slate-300 shrink-0" />
              <a 
                href="https://www.google.com/maps/search/?api=1&query=Jobgarh,+Singrauli+Madhya+Pradesh+486886" 
                target="_blank" 
                rel="noopener noreferrer"
                className="hover:text-white hover:underline underline-offset-4 transition-colors"
              >
                Jobgarh, Singrauli Madhya Pradesh 486886
              </a>
            </li>
          </ul>
        </div>
      </div>

      <div className="max-w-[1200px] mx-auto pt-8 border-t border-white/10 flex flex-col sm:flex-row items-center justify-between gap-4 text-center sm:text-left">
        <p className="text-slate-300 text-xs">
          © {new Date().getFullYear()} India Cyber Cafe. All rights reserved. Designed for speed and security.
        </p>
        <div className="flex items-center gap-3 text-xs text-slate-300">
          <Link to="/sitemap.html" className="hover:text-white hover:underline underline-offset-4 transition-colors">HTML Sitemap</Link>
          <span>•</span>
          <a href="/sitemap.xml" target="_blank" rel="noopener noreferrer" className="hover:text-white hover:underline underline-offset-4 transition-colors">XML Sitemap</a>
          <span>•</span>
          <a href="/robots.txt" target="_blank" rel="noopener noreferrer" className="hover:text-white hover:underline underline-offset-4 transition-colors">Robots.txt</a>
        </div>
      </div>
      <ConsentPreferencesModal
        isOpen={isPreferencesOpen}
        onClose={() => setIsPreferencesOpen(false)}
      />
    </footer>
  );
}
