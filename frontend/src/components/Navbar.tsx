import { NotificationBell } from '../features/notifications/NotificationBell';
import { Link, useLocation } from 'react-router-dom';
import { workspaceRoutes } from '../features/dashboard/navigation';
import { Home, ShieldCheck, LogOut } from 'lucide-react';
import brandLogo from '../assets/logo.webp';
import { User } from '../types';
import { NavbarClock } from './NavbarClock';
import { ThemeToggle } from './ThemeToggle';

interface NavbarProps {
  canManage: boolean; adminNavPending: boolean; user: User; onOpenProfile: () => void; onLogout: () => void; onOpenNotifications: () => void;
}

export function Navbar({ canManage, adminNavPending, user, onOpenProfile, onLogout, onOpenNotifications }: NavbarProps) {
  const location = useLocation();
  const isDashboard = location.pathname === '/' || location.pathname === workspaceRoutes.dashboard.path;
  const isAdmin = location.pathname.startsWith(workspaceRoutes.admin.path);
  const adminButtonContent = <><ShieldCheck size={18} aria-hidden="true" /><span>Quản trị</span></>;
  const names = user.full_name.trim().split(/\s+/);
  const initials = (names[0]?.[0] || '') + (names.length > 1 ? names[names.length - 1][0] : '');

  return <header className="platform-navbar">
    <div className="nav-start">
      <Link to={workspaceRoutes.dashboard.path} className="nav-brand" aria-label="Đông Tây One" title="Đông Tây One - Về trang chủ">
        <span className="nav-brand-mark"><img src={brandLogo} alt="Đông Tây One" className="nav-brand-logo" width={44} height={44} decoding="async" fetchPriority="high" /></span>
        <div className="nav-brand-text"><strong className="nav-brand-name">ĐÔNG TÂY ONE</strong><span>Everything In One Place</span></div>
      </Link>
      <nav className="nav-primary" aria-label="Điều hướng chính">
        <Link to={workspaceRoutes.dashboard.path} className={`btn nav-home ${isDashboard ? 'is-active' : ''}`} aria-label="Về trang chủ" title="Về trang chủ">
          <Home size={18} aria-hidden="true" /><span>Trang chủ</span>
        </Link>
        {canManage && (
          <Link to={workspaceRoutes.admin.path} className={`btn nav-admin ${isAdmin ? 'is-active' : ''}`} aria-label="Quản trị" title="Quản trị hệ thống">
            {adminButtonContent}
          </Link>
        )}
        {adminNavPending && <button className="btn nav-admin" type="button" disabled aria-busy="true" title="Đang kiểm tra quyền quản trị">
          {adminButtonContent}
        </button>}
      </nav>
    </div>
    <NavbarClock />
    <div className="nav-actions">
      <NotificationBell onOpenAll={onOpenNotifications} />
      <ThemeToggle />
      <button type="button" className="user-badge" onClick={onOpenProfile} title="Xem hồ sơ tài khoản" aria-label={`Hồ sơ của ${user.full_name}`}>
        <span className="user-avatar"><span>{initials.toUpperCase()}</span>{user.avatar_url && <img key={user.avatar_url} src={user.avatar_url} alt="" onError={event => { event.currentTarget.style.display = 'none'; }} />}</span>
        <span className="user-info"><span className="user-name">{user.full_name}</span><span className="user-dept">{user.department}</span></span>
      </button>
      <button type="button" onClick={onLogout} className="btn btn-outline btn-sm workspace-logout" title="Đăng xuất" aria-label="Đăng xuất"><LogOut size={17} /></button>
    </div>
  </header>;
}
