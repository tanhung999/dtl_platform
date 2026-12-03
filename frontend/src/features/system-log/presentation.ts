import type { AuditEntry, AuditLabels } from '../access/api';
import { permissionNames } from '../access/platformPermissions';
import type { Outcome, UserActivity } from './api';

const operations: Record<string, string> = {
  sign_in: 'Đăng nhập Platform',
  sign_out: 'Đăng xuất Platform',
  session_revoked: 'Thu hồi phiên Platform',
  sso_launch: 'Cấp vé truy cập SSO',
  sso_verify: 'Xác minh vé truy cập SSO',
  app_sign_in: 'Đăng nhập ứng dụng',
  app_sign_out: 'Đăng xuất ứng dụng',
  app_session_revoked: 'Thu hồi phiên ứng dụng',
};

const sources: Record<string, string> = { platform: 'Platform', keycloak: 'Platform qua Keycloak', application: 'Ứng dụng đích xác nhận' };
const reasons: Record<string, string> = {
  invalid_credentials: 'Tên đăng nhập hoặc mật khẩu không chính xác.',
  unknown_account: 'Không tìm thấy tài khoản khớp với tên đăng nhập hoặc email.',
  keycloak_credentials_rejected: 'Keycloak từ chối thông tin đăng nhập.',
  account_unavailable: 'Tài khoản chưa được liên kết hoặc đã bị khóa.',
  account_not_linked: 'Danh tính Keycloak chưa được liên kết với tài khoản Platform.',
  account_disabled: 'Tài khoản đã bị dừng hoạt động.',
  identity_unavailable: 'Dịch vụ xác thực tạm thời không khả dụng.',
  identity_unreachable: 'Platform không kết nối được với Keycloak.',
  oidc_not_configured: 'Cấu hình đăng nhập qua Keycloak chưa hoàn tất.',
  invalid_oidc_state: 'Yêu cầu xác thực đã hết hạn hoặc không hợp lệ.',
  oidc_session_expired: 'Yêu cầu đăng nhập qua Keycloak đã hết hạn.',
  invalid_oidc_response: 'Danh tính trong phản hồi xác thực không hợp lệ.',
  oidc_code_rejected: 'Keycloak từ chối mã xác thực.',
  admin_password_reset: 'Quản trị viên đặt lại mật khẩu.',
  password_changed: 'Người dùng đã thay đổi mật khẩu.',
  security_revocation: 'Phiên được thu hồi theo chính sách bảo mật.',
  platform_revocation: 'HRM đã áp dụng yêu cầu thu hồi các phiên cũ từ Platform.',
  access_revoked: 'HRM đã kết thúc phiên sau khi quyền truy cập, liên kết hoặc phiên bản xác thực thay đổi.',
  client_sign_out: 'Người dùng đăng xuất khỏi giao diện Platform.',
  unknown_application: 'Ứng dụng không tồn tại trong danh mục.',
  application_unavailable: 'Ứng dụng đang tạm ngừng hoặc đang phát triển.',
  access_denied: 'Tài khoản chưa được cấp quyền truy cập ứng dụng.',
  identity_required: 'Ứng dụng yêu cầu tài khoản đã liên kết với Keycloak.',
  invalid_return_path: 'Đường dẫn quay lại ứng dụng không hợp lệ.',
  invalid_ticket: 'Vé SSO đã hết hạn hoặc không hợp lệ.',
  ticket_used: 'Vé SSO đã được xác minh trước đó.',
};

export const outcomeLabels: Record<Outcome, string> = { success: 'Thành công', denied: 'Bị từ chối', failure: 'Thất bại' };

export function describeActivity(entry: UserActivity) {
  const recordedReason = entry.reason && reasons[entry.reason];
  return {
    operation: operations[entry.action] ?? 'Hoạt động của người dùng',
    source: entry.action === 'sso_verify' ? 'Máy chủ ứng dụng xác minh qua Platform' : sources[entry.source] ?? 'Hệ thống',
    reason: recordedReason || (entry.outcome !== 'success' ? 'Chưa ghi nhận nguyên nhân cụ thể.' : ''),
    outcome: outcomeLabels[entry.outcome] ?? 'Đã ghi nhận',
  };
}

type AuditField = { label: string; value: string };

function values(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function enabled(value: boolean) { return value ? 'Đã bật' : 'Đã tắt'; }

export function auditFields(entry: AuditEntry, side: 'before' | 'after', labels?: AuditLabels): AuditField[] {
  const changes = (entry.changes || {}) as Record<string, unknown>;
  const snapshot = side === 'after' && changes.after === undefined ? changes : changes[side];
  const fields: AuditField[] = [];
  if (Array.isArray(snapshot)) {
    fields.push({ label: 'Quyền Platform', value: values(snapshot).map(code => permissionNames[code] || code).join(', ') || 'Chưa cấp quyền' });
  } else if (typeof snapshot === 'boolean') {
    fields.push({ label: 'Trạng thái quyền', value: enabled(snapshot) });
  } else if (snapshot === null && entry.action === 'calendar_revoked') {
    fields.push({ label: 'Quyền xem lịch', value: 'Đã thu hồi' });
  } else if (snapshot && typeof snapshot === 'object') {
    const data = snapshot as Record<string, unknown>;
    let accessLabel = 'Quyền mở ứng dụng';
    if (entry.action === 'application.legacy_login.updated') accessLabel = 'Đăng nhập độc lập';
    if (entry.action.startsWith('application_provisioning_')) accessLabel = 'Tự tạo tài khoản khi đăng nhập lần đầu';
    const flags = { enabled: accessLabel, is_active: 'Tài khoản hoạt động', platform_admin: 'Quản trị Platform',
      share_events: 'Xem sự kiện', share_tasks: 'Xem công việc', share_notes: 'Xem ghi chú',
      access_revoked: 'Thu hồi quyền mở ứng dụng' };
    for (const [key, label] of Object.entries(flags)) {
      if (typeof data[key] === 'boolean') fields.push({ label, value: enabled(data[key]) });
    }
    for (const [key, label] of Object.entries({ full_name: 'Họ tên', email: 'Email', workflow_username: 'Tài khoản Workflow' })) {
      const value = data[key];
      if (typeof value === 'string') fields.push({ label, value: value || 'Chưa ghi nhận' });
    }
    if (typeof data.revoked_sessions === 'number') fields.push({ label: 'Số phiên đã thu hồi', value: String(data.revoked_sessions) });
    const role = data.role_id ?? data.role_key;
    const roles = values(data.role_keys);
    if (!roles.length && typeof role === 'string' && role) roles.push(role);
    if (roles.length || 'role_id' in data || 'role_key' in data || Array.isArray(data.role_keys)) {
      fields.push({ label: 'Vai trò', value: roles.map(key => labels?.roles[key] ?? key.slice(key.lastIndexOf(':') + 1)).join(', ') || 'Chưa gán vai trò' });
    }
    const permissionName = (code: string) => labels?.permissions[code] ?? permissionNames[code] ?? code;
    const permissions = data.permission_keys ?? data.permission_ids ?? data.permissions;
    if (Array.isArray(permissions)) {
      fields.push({ label: 'Quyền ứng dụng', value: values(permissions).map(permissionName).join(', ') || 'Chưa cấp quyền' });
    }
    if (data.permission_overrides && typeof data.permission_overrides === 'object') {
      const overrides = Object.entries(data.permission_overrides).flatMap(([code, grant]) => typeof grant === 'boolean'
        ? [`${permissionName(code)} (${grant ? 'Cấp' : 'Thu hồi'})`] : []);
      fields.push({ label: 'Điều chỉnh quyền riêng', value: overrides.join(', ') || 'Theo quyền của vai trò' });
    }
    if (Array.isArray(data.project_names)) fields.push({ label: 'Dự án', value: values(data.project_names).join(', ') || 'Chưa chọn' });
  }
  const scope = changes[`scope_${side}`] as { mode?: string } | undefined;
  if (scope?.mode) fields.push({ label: 'Phạm vi giao việc', value: scope.mode === 'current_department'
    ? 'Phòng ban hiện tại' : values(side === 'after' ? changes.scope_department_names : changes.scope_department_names_before).join(', ') || 'Các phòng ban đã chọn' });
  const followerNames = changes[`follower_department_names_${side}`];
  if (Array.isArray(followerNames)) fields.push({ label: 'Phòng ban được theo dõi', value: values(followerNames).join(', ') || 'Chưa chọn' });
  return fields;
}

export function auditSource(entry: AuditEntry): string {
  const changes = (entry.changes || {}) as Record<string, unknown>;
  if (changes.source === 'sso') return 'Tự động qua SSO';
  if (changes.origin === 'hrm') return 'DT HRM';
  return 'Platform';
}
