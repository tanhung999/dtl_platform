import type { AuditEntry } from './api';
import { permissionNames } from './platformPermissions';
const labels: Record<string, string> = {
  task_assignment_revoked_department_change: 'Thu hồi quyền giao việc khi đổi phòng ban',
  platform_permissions_updated: 'Cập nhật quyền Platform',
  sharing_capability_granted: 'Cấp quyền chia sẻ lịch',
  sharing_capability_revoked: 'Thu hồi quyền chia sẻ lịch',
  calendar_shared: 'Chia sẻ lịch cho người xem',
  calendar_scope_changed: 'Đổi phạm vi xem lịch',
  calendar_revoked: 'Thu hồi quyền xem lịch',
  application_access_updated: 'Cập nhật quyền ứng dụng',
  application_account_linked: 'Liên kết tài khoản ứng dụng',
  application_policy_imported: 'Liên kết và nhập quyền từ ứng dụng',
  application_account_unlinked: 'Hủy liên kết tài khoản ứng dụng',
  application_account_provisioned: 'Tạo tài khoản khi đăng nhập lần đầu',
  application_provisioning_requested: 'Yêu cầu thay đổi quyền tự tạo tài khoản',
  application_provisioning_updated: 'Thay đổi quyền tự tạo tài khoản',
  application_unlink_requested: 'Yêu cầu hủy liên kết tài khoản',
  application_unlink_rejected: 'Ứng dụng từ chối hủy liên kết tài khoản',
  application_hrm_policy_updated: 'Cập nhật vai trò và quyền HRM',
  'application.legacy_login.updated': 'Cập nhật đăng nhập độc lập',
  follower_department_scope_revoked_department_change: 'Thu hồi phạm vi thêm người theo dõi khi đổi phòng ban',
  user_created: 'Tạo tài khoản',
  user_updated: 'Cập nhật tài khoản',
  user_password_reset: 'Đặt lại mật khẩu',
};

export const auditApplicationNames: Record<string, string> = {
  platform: 'Platform',
  bookingreports: 'DT Booking 360',
  workflows: 'DT Workflow',
  itam: 'DT Assets',
  hrm: 'DTL HRM',
};

function formatScope(value: unknown) {
  if (!value || typeof value !== 'object') return '';
  const flags = value as Record<string, boolean>;
  return [
    flags.share_events ? 'Sự kiện' : '',
    flags.share_tasks ? 'Công việc' : '',
    flags.share_notes ? 'Ghi chú' : '',
  ].filter(Boolean).join(', ');
}

interface ParsedAudit {
  category: string;
  target: string;
  statusText: string;
  statusType: 'success' | 'danger' | 'info' | 'neutral';
  role?: string;
  details?: string;
}

export function parseAuditEntry(entry: AuditEntry): ParsedAudit {
  const changes = (entry.changes || {}) as Record<string, unknown>;
  const after = (changes.after || {}) as Record<string, unknown>;
  const before = (changes.before || {}) as Record<string, unknown>;

  if (entry.action === 'task_assignment_revoked_department_change') {
    return { category: 'Platform', target: 'Giao công việc', statusText: 'Đã thu hồi', statusType: 'danger', details: 'Tài khoản đã chuyển phòng ban. Cần cấp lại quyền và phạm vi giao việc.' };
  }

  if (entry.action === 'platform_permissions_updated') {
    const previous = Array.isArray(changes.before) ? changes.before as string[] : [];
    const next = Array.isArray(changes.after) ? changes.after as string[] : [];
    const added = next.filter(code => !previous.includes(code)).map(code => permissionNames[code] || code);
    const removed = previous.filter(code => !next.includes(code)).map(code => permissionNames[code] || code);
    const scopeChanged = JSON.stringify(changes.scope_before) !== JSON.stringify(changes.scope_after);
    const scope = changes.scope_after as { mode?: string } | undefined;
    const scopeDescription = scopeChanged && next.includes('tasks.assign') ? scope?.mode === 'selected_departments' ? `Phạm vi: ${(changes.scope_department_names as string[] || []).join(', ')}` : 'Phạm vi: Phòng ban hiện tại' : '';
    return { category: 'Platform', target: 'Quyền Platform', statusText: 'Đã cập nhật', statusType: 'info',
      details: [added.length ? `Cấp: ${added.join(', ')}` : '', removed.length ? `Thu hồi: ${removed.join(', ')}` : '', scopeDescription].filter(Boolean).join(' · ') };
  }

  if (entry.action === 'application_account_linked') {
    return {
      category: 'Ứng dụng', target: 'DT Workflow', statusText: 'Đã liên kết', statusType: 'success',
      details: `Tài khoản Workflow: @${String(after.workflow_username || '')}`
    };
  }
  if (entry.action === 'application_account_unlinked') {
    const appName = auditApplicationNames[auditApplicationKey(entry)] ?? 'Ứng dụng';
    const username = typeof after.workflow_username === 'string' ? `@${after.workflow_username}` : '';
    let action = '';
    if (after.enabled === true) action = 'Giữ quyền mở ứng dụng';
    if (after.enabled === false || changes.access_revoked === true) action = 'Đã thu hồi quyền mở ứng dụng';
    return {
      category: 'Ứng dụng', target: appName, statusText: 'Đã hủy liên kết', statusType: 'danger',
      details: [username, action].filter(Boolean).join(' · '),
    };
  }

  if (entry.action === 'application_access_updated') {
    const appKey = String(changes.application || '');
    const appName = auditApplicationNames[appKey] || 'Ứng dụng';
    const isGranted = Boolean(after.enabled);
    const accessChanged = before.enabled !== after.enabled;
    const roleId = String(after.role_id || '');
    const roleParts = roleId ? roleId.split(':') : [];
    const roleName = roleParts.length > 0 ? roleParts[roleParts.length - 1] : '';
    const roleChanged = before.role_id !== after.role_id && Boolean(roleName);

    return {
      category: 'Ứng dụng',
      target: appName,
      statusText: accessChanged ? (isGranted ? 'Đã cấp' : 'Đã thu hồi') : 'Đã cập nhật',
      statusType: accessChanged ? (isGranted ? 'success' : 'danger') : 'info',
      role: isGranted && roleName ? `Vai trò: ${roleName}` : (roleChanged ? `Đổi vai trò: ${roleName}` : undefined),
    };
  }

  if (entry.action === 'sharing_capability_granted') {
    return {
      category: 'Lịch',
      target: 'Quyền chia sẻ lịch',
      statusText: 'Đã cấp',
      statusType: 'success',
    };
  }

  if (entry.action === 'sharing_capability_revoked') {
    return {
      category: 'Lịch',
      target: 'Quyền chia sẻ lịch',
      statusText: 'Đã thu hồi',
      statusType: 'danger',
    };
  }

  if (entry.action === 'calendar_shared') {
    const s = formatScope(after);
    return {
      category: 'Lịch',
      target: 'Chia sẻ lịch xem',
      statusText: 'Đã chia sẻ',
      statusType: 'success',
      details: s ? `Phạm vi: ${s}` : undefined,
    };
  }

  if (entry.action === 'calendar_scope_changed') {
    const s = formatScope(after);
    return {
      category: 'Lịch',
      target: 'Phạm vi xem lịch',
      statusText: 'Đổi phạm vi',
      statusType: 'info',
      details: s ? `Phạm vi: ${s}` : undefined,
    };
  }

  if (entry.action === 'calendar_revoked') {
    return {
      category: 'Lịch',
      target: 'Quyền xem lịch',
      statusText: 'Đã thu hồi',
      statusType: 'danger',
    };
  }

  if (entry.action === 'user_created') {
    return {
      category: 'Tài khoản',
      target: 'Tài khoản hệ thống',
      statusText: 'Đã tạo mới',
      statusType: 'success',
    };
  }

  if (entry.action === 'user_password_reset') {
    return {
      category: 'Bảo mật',
      target: 'Mật khẩu tài khoản',
      statusText: changes.self_service === true ? 'Đã thay đổi' : 'Đã đặt lại',
      statusType: 'info',
    };
  }

  if (entry.action === 'user_updated') {
    const isLocked = after.is_active === false;
    return {
      category: 'Tài khoản',
      target: 'Thông tin tài khoản',
      statusText: isLocked ? 'Đã khóa' : 'Cập nhật',
      statusType: isLocked ? 'danger' : 'info',
      details: after.platform_admin ? 'Quản trị Platform' : undefined,
    };
  }

  return {
    category: 'Hệ thống',
    target: labels[entry.action] ?? 'Thay đổi quyền',
    statusText: 'Ghi nhận',
    statusType: 'neutral',
  };
}

export function formatAuditTime(isoString: string, includeSeconds = false) {
  try {
    const date = new Date(isoString);
    const timeStr = new Intl.DateTimeFormat('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      second: includeSeconds ? '2-digit' : undefined,
      timeZone: 'Asia/Ho_Chi_Minh',
      hourCycle: 'h23',
    }).format(date);
    const dateStr = new Intl.DateTimeFormat('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      timeZone: 'Asia/Ho_Chi_Minh',
    }).format(date);
    return `${timeStr} · ${dateStr}`;
  } catch {
    return isoString;
  }
}

export function auditApplicationKey(entry: AuditEntry): string {
  const application = (entry.changes as Record<string, unknown>)?.application;
  return typeof application === 'string' ? application : 'platform';
}
