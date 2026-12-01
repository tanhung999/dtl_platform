import { requestWithTimeout } from '../../services/requestTimeout';

export interface EmployeeProfile {
  id: string;
  employee_code: string;
  full_name: string;
  email: string;
  department_name: string | null;
  position_name: string | null;
  linked: boolean;
  revision: string;
}

export interface AccountIdentity {
  username: string;
  full_name: string;
  email: string;
}

export interface EmployeeLinkState {
  account: AccountIdentity;
  has_hrm_account: boolean;
  current: EmployeeProfile | null;
  pending: { profile: EmployeeProfile | null; issue: string | null } | null;
  revision: string;
}

const path = (userId: string) => `/api/admin/users/${encodeURIComponent(userId)}/hrm-employee-link`;

export const hrmEmployeeApi = {
  list: (q: string, offset: number, signal?: AbortSignal) => requestWithTimeout<{
    items: EmployeeProfile[]; has_more: boolean;
  }>(`/api/admin/users/hrm-employee-candidates?${new URLSearchParams({ q, offset: String(offset) })}`,
    { signal, cache: 'no-store' }),
  status: (userId: string, signal?: AbortSignal) => requestWithTimeout<EmployeeLinkState>(path(userId), { signal, cache: 'no-store' }),
  save: (userId: string, state: EmployeeLinkState, profile: EmployeeProfile | null) =>
    requestWithTimeout<EmployeeLinkState>(path(userId), {
      method: 'PUT',
      body: JSON.stringify({
        employee_id: profile?.id ?? null,
        employee_revision: profile?.revision ?? null,
        expected_revision: state.revision,
      }),
    }),
};
