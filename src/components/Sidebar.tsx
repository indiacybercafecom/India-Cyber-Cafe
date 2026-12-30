import { motion, AnimatePresence } from 'motion/react';
import { UserProfile } from '../types';
import { IconRenderer } from './Icons';
import { UserAvatar } from './UserAvatar';
import { auth } from '../firebase';
import { isAdminUser, isOperatorUser, isSuperAdmin, isUserDisabled } from '../utils/permissions';

interface SidebarProps {
  isOpen: boolean;
  onClose: () => void;
  user: UserProfile | null;
  onNavigate: (page: string) => void;
  onLogout: () => void;
}

export function Sidebar({ isOpen, onClose, user, onNavigate, onLogout }: SidebarProps) {
  const menuItems = [
    { id: 'home', label: 'Home', icon: 'house' },
    { id: 'services', label: 'Services', icon: 'layer-group' },
    { id: 'price-list', label: 'Price List', icon: 'receipt-view-pricing' },
    { id: 'forms-documents', label: 'Forms & Documents', icon: 'file-text' },
    { id: 'tools', label: 'Tools', icon: 'wrench' },
    { id: 'my-documents', label: 'My Documents', icon: 'hard-drive' },
    { id: 'store', label: 'Store', icon: 'shopping-bag' },
    { id: 'track', label: 'My Applications', icon: 'list-check' },
    { id: 'profile', label: 'Edit Profile', icon: 'user-pen' },
  ];

  if (isAdminUser(user)) {
    menuItems.push({ id: 'admin', label: 'Admin Panel', icon: 'shield-halved' });
  }
  if (isOperatorUser(user)) {
    menuItems.push({ id: 'operator', label: 'Operator Panel', icon: 'desktop' });
  }

  return (
    <>
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 app-safe-inset bg-black/50 z-[1500]"
          />
        )}
      </AnimatePresence>

      <motion.div
        initial={{ x: 300 }}
        animate={{ x: isOpen ? 0 : 300 }}
        transition={{ type: 'spring', damping: 25, stiffness: 200 }}
        className="fixed top-[env(safe-area-inset-top)] right-0 w-full max-w-[280px] h-[calc(100%-env(safe-area-inset-top))] bg-white z-[2000] shadow-lg flex flex-col overflow-y-auto pb-[env(safe-area-inset-bottom)]"
      >
        <div className="p-6 bg-navy text-white relative flex items-center gap-3">
          <UserAvatar 
            user={user}
            authUser={auth.currentUser}
            className="w-12 h-12 rounded-full border border-white/30 object-cover shrink-0"
          />
          <div className="flex-1 min-w-0 pr-6">
            <h4 className="font-bold text-base leading-tight truncate flex items-center gap-1.5">
              Hi, {user?.name ? user.name.split(' ')[0] : 'Guest'}
            </h4>
            <span className="inline-block px-2 py-0.5 bg-white/20 rounded text-xs font-bold mt-1">
              {isUserDisabled(user) ? 'Disabled' : isSuperAdmin(user) ? 'Super Admin' : (user?.role || 'User')}
            </span>
          </div>
          <button 
            onClick={onClose}
            className="absolute top-4 right-4 w-8 h-8 bg-white/10 rounded-full flex items-center justify-center hover:bg-white/30 transition z-20 border border-white/10"
            title="Close Sidebar"
          >
            <IconRenderer name="x" className="w-4 h-4" />
          </button>
        </div>

        <ul className="flex-1 p-3 space-y-1">
          {menuItems.map(item => (
            <li key={item.id}>
              <button
                onClick={() => { onNavigate(item.id); onClose(); }}
                className="w-full flex items-center justify-between min-h-11 px-3 py-2 rounded-xl text-ink-muted font-medium transition-colors hover:bg-surface-muted hover:text-navy text-sm"
              >
                <div className="flex items-center gap-3">
                  <IconRenderer name={item.icon || 'layers'} className="w-5 h-5 text-slate-500" />
                  <span>{item.label}</span>
                </div>
                {item.id === 'profile' && user && (!user.phone || !user.phone.trim()) && (
                  <span className="text-xs bg-amber-100 text-amber-800 font-bold px-1.5 py-0.5 rounded-full border border-amber-200">
                    Add Mobile
                  </span>
                )}
              </button>
            </li>
          ))}
          
          <li className="mt-auto pt-4 border-t border-slate-100">
            <div className="px-3 mb-4">
              <p className="text-xs font-bold text-slate-500 mb-3">Connect With Us</p>
              <div className="grid grid-cols-4 gap-2">
                {[
                  { name: 'facebook', url: 'https://www.facebook.com/share/17CF8MzE4n/', icon: 'https://indiacybercafe.com/wp-content/uploads/2025/10/facebook.png' },
                  { name: 'instagram', url: 'https://www.instagram.com/indiacybercafe?igsh=bDVrbGN4eGRucmRp', icon: 'https://indiacybercafe.com/wp-content/uploads/2025/10/instagram.png' },
                  { name: 'youtube', url: 'https://youtube.com/@india-cybercafe?si=rVycPzAVMzeKy9gA', icon: 'https://indiacybercafe.com/wp-content/uploads/2025/10/youtube.png' },
                  { name: 'twitter', url: 'https://x.com/indiacybercafe_?t=3Jh0boTTaj_z6uLEBBxLVQ&s=09', icon: 'https://indiacybercafe.com/wp-content/uploads/2025/10/twitter.png' },
                  { name: 'linkedin', url: 'https://www.linkedin.com/in/india-cyber-cafe-3481b8386?utm_source=share_via&utm_content=profile&utm_medium=member_android', icon: 'https://indiacybercafe.com/wp-content/uploads/2025/10/linkedin.png' },
                  { name: 'snapchat', url: 'https://www.snapchat.com/add/indiacybercafe?share_id=JDrbhpRfolo&locale=en-IN', icon: 'https://indiacybercafe.com/wp-content/uploads/2025/10/snapchat.png' },
                  { name: 'telegram', url: 'https://t.me/indiacybercafe', icon: 'https://indiacybercafe.com/wp-content/uploads/2025/10/telegram.png' },
                  { name: 'whatsapp', url: 'https://whatsapp.com/channel/0029VbAAJQACsU9JgWj4Lq2C', icon: 'https://indiacybercafe.com/wp-content/uploads/2025/10/whatsapp.png' },
                ].map(social => (
                  <a 
                    key={social.name} 
                    href={social.url} 
                    target="_blank" 
                    rel="noopener noreferrer"
                    className="w-10 h-10 rounded-xl bg-slate-50 flex items-center justify-center hover:bg-primary/10 transition border border-slate-100 group"
                  >
                    <img src={social.icon} alt={social.name} className="w-5 h-5 grayscale group-hover:grayscale-0 transition" referrerPolicy="no-referrer" />
                  </a>
                ))}
              </div>
            </div>
            <button
              onClick={onLogout}
              className="w-full flex items-center gap-3 min-h-11 px-3 py-2 rounded-xl text-status-danger font-medium transition-colors hover:bg-status-danger-bg text-sm"
            >
              <IconRenderer name="right-from-bracket" className="w-5 h-5" />
              Logout
            </button>
          </li>
        </ul>
      </motion.div>
    </>
  );
}
