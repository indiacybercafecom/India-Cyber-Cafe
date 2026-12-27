import { User as FirebaseUser } from 'firebase/auth';
import { NavLink } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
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
  /** Centered page title (Android app bar). Ignored on the home variant. */
  title?: string;
  /** Home screen shows the brand bar; every other page shows Back + centered title. */
  variant?: 'home' | 'page';
  onBackClick?: () => void;
}

const NAV_LINKS = [
  { to: '/', label: 'Home', end: true },
  { to: '/services', label: 'Services', end: false },
  { to: '/store', label: 'Store', end: false },
  { to: '/track', label: 'Track', end: false },
];

/** Shared header height (Android app bar: 56dp mobile, 64dp larger screens). Keep in sync with APP_HEADER_OFFSET_CLASS. */
const HEADER_SHELL =
  'fixed top-0 inset-x-0 z-[1000] bg-white border-b border-line pt-[env(safe-area-inset-top)]';
const HEADER_ROW = 'relative h-14 sm:h-16 w-full flex items-center justify-between gap-2';

/** Top padding for page content so it never sits under the fixed header (includes iOS/PWA safe area). */
export const APP_HEADER_OFFSET_CLASS = 'pt-[calc(5.5rem+env(safe-area-inset-top))] sm:pt-[calc(6rem+env(safe-area-inset-top))]';

function HeaderAccountSlot({
  user,
  authUser,
  loading,
  onLoginClick,
  onMenuClick,
}: Pick<NavbarProps, 'user' | 'authUser' | 'loading' | 'onLoginClick' | 'onMenuClick'>) {
  return (
      <div className="flex items-center gap-2 sm:gap-4">
        {loading ? (
          <div className="w-20 sm:w-24 h-10 bg-surface-muted rounded-xl" aria-hidden="true" />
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
  );
}

export function Navbar({
  user,
  authUser,
  loading,
  onLoginClick,
  onMenuClick,
  onLogoClick,
  title,
  variant = 'home',
  onBackClick,
}: NavbarProps) {
  if (variant === 'page') {
    return (
      <header data-testid="app-header" className={HEADER_SHELL}>
        <nav aria-label="Page" className={`${HEADER_ROW} px-2 sm:px-4 lg:px-6`}>
          <button
            type="button"
            data-testid="app-header-back"
            onClick={onBackClick}
            aria-label="Go back"
            title="Back"
            className="relative z-10 flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-full text-navy transition-colors hover:bg-surface-muted active:bg-line focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy/30"
          >
            <ArrowLeft className="h-6 w-6" strokeWidth={2.25} />
          </button>

          <p
            data-testid="app-header-title"
            title={title}
            className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[calc(100%-11.5rem)] sm:w-[calc(100%-16rem)] max-w-2xl truncate text-center text-base sm:text-lg font-semibold leading-tight tracking-tight text-navy"
          >
            {title}
          </p>

          <div className="relative z-10 flex shrink-0 items-center pr-1 sm:pr-0">
            <HeaderAccountSlot user={user} authUser={authUser} loading={loading} onLoginClick={onLoginClick} onMenuClick={onMenuClick} />
          </div>
        </nav>
      </header>
    );
  }

  return (
    <header data-testid="app-header" className={HEADER_SHELL}>
    <nav aria-label="Main" className={`${HEADER_ROW} gap-4 px-4 sm:px-6 lg:px-8`}>
      <button type="button" className="flex items-center cursor-pointer rounded-lg" onClick={onLogoClick} aria-label="India Cyber Cafe home">
        <img 
          src="https://indiacybercafe.com/wp-content/uploads/2025/12/india-cyber-cafe-main-logo-headeer.png" 
          alt="India Cyber Cafe" 
          className="h-9 sm:h-11 w-auto object-contain"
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
      
      <HeaderAccountSlot user={user} authUser={authUser} loading={loading} onLoginClick={onLoginClick} onMenuClick={onMenuClick} />
    </nav>
    </header>
  );
}
