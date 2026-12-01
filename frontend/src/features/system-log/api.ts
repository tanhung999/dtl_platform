import type { AuditEntry, AuditLabels, AuditPage } from '../access/api';
import { requestWithTimeout } from '../../services/requestTimeout';

export type LogTab = 'users' | 'permissions';
export type Outcome = 'success' | 'denied' | 'failure';

export interface UserActivity {
  id: string;
  created_at: string;
  user_id: string | null;
  username: string | null;
  full_name: string | null;
  actor_username: string | null;
  application_key: string | null;
  action: string;
  outcome: Outcome;
  reason: string | null;
  source: string;
  client_ip?: string | null;
  user_agent?: string | null;
}

export interface LogFilters {
  application: string;
  from_date: string;
  to_date: string;
  outcome: Outcome | '';
}

export const emptyLogFilters: LogFilters = { application: '', from_date: '', to_date: '', outcome: '' };

interface Page<T> { items: T[]; next_cursor: string | null }
export type LogPage = (Page<UserActivity> & { tab: 'users' }) | (AuditPage & { tab: 'permissions' });
export type SelectedLog = { tab: 'users'; entry: UserActivity } | { tab: 'permissions'; entry: AuditEntry; labels?: AuditLabels };

export async function loadLogPage(tab: LogTab, filters: LogFilters, before: string | undefined, signal: AbortSignal): Promise<LogPage> {
  const params = new URLSearchParams({ limit: '20' });
  if (before) params.set('before', before);
  for (const [field, value] of Object.entries(filters)) {
    if (value.trim() && (field !== 'outcome' || tab === 'users')) params.set(field, value.trim());
  }
  const options = { signal, cache: 'no-store' as const };
  if (tab === 'users') {
    const page = await requestWithTimeout<Page<UserActivity>>(`/api/admin/system-log/user-events?${params}`, options);
    return { ...page, tab };
  }
  params.set('labels', 'true');
  const page = await requestWithTimeout<AuditPage>(`/api/access/history?${params}`, options);
  return { ...page, tab };
}
