import { Building2, History, KeyRound, LayoutGrid, ShieldCheck, Users } from 'lucide-react';
import { Navigate, NavLink, Route, Routes } from 'react-router-dom';
import { OrganizationManagement } from '../organization/OrganizationManagement';
import { AccessManagement } from '../access/AccessManagement';
import { UserManagement } from '../users/UserManagement';
import { adminRoutes } from '../dashboard/navigation';
import { ApplicationLoginManagement } from '../apps/ApplicationLoginManagement';
import { SystemLogPage } from '../system-log/SystemLogPage';
import { Capabilities } from '../access/api';
import '../calendar/calendar.css';
import '../calendar-sharing/calendar-sharing.css';
import './admin.css';
import './platform-permissions.css';
import './admin-modern.css';

const sections = {
  users: { path: adminRoutes.users, label: 'Tài khoản', title: 'Quản lý tài khoản', icon: Users },
  organization: { path: adminRoutes.organization, label: 'Tổ chức', title: 'Cơ cấu tổ chức', icon: Building2 },
  permissions: { path: adminRoutes.permissions, label: 'Phân quyền', title: 'Phân quyền tài khoản', icon: KeyRound },
  applications: { path: adminRoutes.applications, label: 'Đăng nhập ứng dụng', title: 'Đăng nhập ứng dụng', icon: LayoutGrid },
  systemLog: { path: adminRoutes.systemLog, label: 'Nhật ký hệ thống', title: 'Nhật ký hệ thống', icon: History },
} as const;

function SectionHeading({ section }: { section: keyof typeof sections }) {
  const { title, icon: Icon } = sections[section];
  return <header className="admin-section-heading">
    <div className="admin-section-icon"><Icon size={21} aria-hidden="true" /></div>
    <h2 id="admin-section-title">{title}</h2>
  </header>;
}

export function AdminPage({ allowed, capabilities, loading, error, onChanged, revision }: {
  allowed: boolean;
  capabilities: Capabilities;
  loading: boolean;
  error: string;
  revision: number;
  onChanged: () => void;
}) {
  const canManage = allowed && capabilities.can_manage;
  return <div className="admin-page">
    <div className="admin-layout">
      <aside className="admin-rail">
        <div className="admin-rail-content">
          <header className="admin-heading">
            <div className="admin-heading-icon"><ShieldCheck size={22} aria-hidden="true" /></div>
            <h1>Quản trị hệ thống</h1>
          </header>
          {!loading && canManage && <nav className="admin-sidebar" aria-label="Danh mục quản trị">
            {Object.values(sections).map(({ path, label, icon: Icon }) => (
              <NavLink key={path} to={path} className={({ isActive }) => isActive ? 'admin-menu-active' : ''}>
                <Icon size={18} aria-hidden="true" /><span>{label}</span>
              </NavLink>
            ))}
          </nav>}
        </div>
      </aside>
      {loading ? <div className="admin-content"><p className="admin-card" role="status">Đang kiểm tra quyền quản trị…</p></div>
        : !canManage ? <div className="admin-content"><p className="admin-card" role="alert">{error || 'Bạn không có quyền truy cập trang quản trị.'}</p></div>
        : <section className="admin-content" aria-labelledby="admin-section-title">
          <Routes>
            <Route index element={<Navigate to={adminRoutes.users} replace />} />
            <Route path="users" element={<><SectionHeading section="users" /><UserManagement onChanged={onChanged} /></>} />
            <Route path="organization" element={<><SectionHeading section="organization" /><OrganizationManagement /></>} />
            <Route path="permissions" element={<><SectionHeading section="permissions" /><AccessManagement revision={revision} onChanged={onChanged} managePlatform={canManage} manageApplications={canManage} /></>} />
            <Route path="applications" element={<><SectionHeading section="applications" /><ApplicationLoginManagement /></>} />
            <Route path="system-log" element={<><SectionHeading section="systemLog" /><SystemLogPage /></>} />
            <Route path="*" element={<Navigate to={adminRoutes.users} replace />} />
          </Routes>
        </section>}
    </div>
  </div>;
}
