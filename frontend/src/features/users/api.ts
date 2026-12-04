import { requestWithTimeout } from '../../services/requestTimeout';

export interface ManagedUser {
  id: string;
  identity_subject: string | null;
  username: string;
  email: string;
  full_name: string;
  department: string;
  job_title: string;
  employee_code: string;
  phone: string;
  office_location: string;
  is_active: boolean;
  platform_admin: boolean;
  created_at: string;
  position_id?: string | null;
  work_location_id?: string | null;
  position_name?: string | null;
  department_id?: string | null;
  work_location_name?: string | null;
}

export interface ManagedUserPage { items: ManagedUser[]; total: number; page: number; has_more: boolean }
export type ManagedUserCreate = Omit<ManagedUser, 'id' | 'identity_subject' | 'is_active' | 'created_at' | 'platform_admin'> & { password: string };
export type ManagedUserUpdate = Pick<ManagedUser, 'email' | 'full_name' | 'department' | 'job_title' | 'employee_code' | 'phone' | 'office_location' | 'is_active' | 'position_id' | 'work_location_id'>;

interface NotificationEmployee { full_name: string; employee_code: string }
type HrmCreateFields = Pick<ManagedUserCreate, 'username' | 'full_name' | 'email' | 'employee_code'> &
  Partial<Pick<ManagedUserCreate, 'phone' | 'department' | 'position_id' | 'job_title'>>;
export type HrmEmployeeNotification =
  | { kind: 'employee_created'; employee: NotificationEmployee & { department_name?: string | null; position_name?: string | null }; fields: HrmCreateFields }
  | { kind: 'employee_terminated'; employee: NotificationEmployee; account: ManagedUser };

const json = (method: string, body: unknown) => ({ method, body: JSON.stringify(body) });
export const usersApi = {
  list: (q = '', page = 1, signal?: AbortSignal) => {
    const params = new URLSearchParams({ page: String(page) });
    if (q.trim()) params.set('q', q.trim());
    return requestWithTimeout<ManagedUserPage>('/api/admin/users?' + params, { signal, cache: 'no-store' });
  },
  hrmNotification: (id: string, signal: AbortSignal) => requestWithTimeout<HrmEmployeeNotification>(
    `/api/admin/users/hrm-notifications/${encodeURIComponent(id)}`, { signal, cache: 'no-store' },
  ),
  create: (payload: ManagedUserCreate, notificationId?: string) => requestWithTimeout<ManagedUser>(
    '/api/admin/users', json('POST', { ...payload, hrm_notification_id: notificationId }),
  ),
  update: (id: string, payload: ManagedUserUpdate, notificationId?: string) => requestWithTimeout<ManagedUser>(
    `/api/admin/users/${id}`, json('PUT', { ...payload, hrm_notification_id: notificationId }),
  ),
  resetPassword: (id: string, password: string) => requestWithTimeout<void>(`/api/admin/users/${id}/password`, json('PUT', { password })),
};
