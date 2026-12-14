import { User as FirebaseUser } from 'firebase/auth';
import { NavLink } from 'react-router-dom';
import { UserProfile } from '../types';
import { IconRenderer } from './Icons';

import { UserAvatar } from './UserAvatar';

interface NavbarProps {
  user: UserProfile | null;
  authUser: FirebaseUser | null;
  loading?: boolean;
  onLoginClick: () => void;
  onMenuClick: () => void;
  onLogoClick: () => void;
}

const NAV_LINKS = [
  { to: '/', label: 'Home', end: true },
  { to: '/services', label: 'Services', end: false },
  { to: '/store', label: 'Store', end: false },
  { to: '/track', label: 'Track', end: false },
];

export function Navbar({ user, authUser, loading, onLoginClick, onMenuClick, onLogoClick }: NavbarProps) {
  return (
    <nav aria-label="Main" className="fixed top-0 w-full h-16 sm:h-[72px] bg-white border-b border-line flex justify-between items-center gap-4 px-4 sm:px-6 lg:px-8 z-[1000]">
      <button type="button" className="flex items-center cursor-pointer rounded-lg" onClick={onLogoClick} aria-label="India Cyber Cafe home">
        <img 
          src="https://indiacybercafe.com/wp-content/uploads/2025/12/india-cyber-cafe-main-logo-headeer.png" 
          alt="India Cyber Cafe" 
          className="h-10 sm:h-12 w-auto object-contain"
          referrerPolicy="no-referrer"
        />
      </button>

      <ul className="hidden md:flex items-center gap-1 h-full">
        {NAV_LINKS.map(link => (
          <li key={link.to} className="h-full">
            <NavLink
              to={link.to}
              end={link.end}
              className={({ isActive }) =>
                `relative flex h-full items-center px-3 text-sm font-medium transition-colors ${
                  isActive
                    ? 'text-navy after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-full after:bg-primary'
                    : 'text-ink-muted hover:text-navy'
                }`
              }
            >
              {link.label}
            </NavLink>
          </li>
        ))}
      </ul>
      
      <div className="flex items-center gap-2 sm:gap-4">
        {loading ? (
          <div className="w-24 h-10 bg-surface-muted rounded-xl" aria-hidden="true" />
        ) : !authUser ? (
          <button 
            className="btn-outline min-h-10 px-4 sm:px-5 py-2"
            onClick={onLoginClick}
          >
            Login
          </button>
        ) : (
          <button 
            type="button"
            aria-label="Open account menu"
            className="flex items-center gap-2 bg-white hover:bg-surface-muted p-1 sm:pr-3 rounded-full cursor-pointer transition-colors border border-line"
            onClick={onMenuClick}
          >
            <UserAvatar 
              user={user}
              authUser={authUser}
              className="w-8 h-8 sm:w-9 sm:h-9 rounded-full object-cover"
            />
            <span className="hidden sm:inline text-sm font-medium text-navy">Menu</span>
          </button>
        )}
      </div>
    </nav>
  );
}
