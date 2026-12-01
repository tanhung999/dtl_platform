import { useEffect, useState } from 'react';
import { readViewMemory, writeViewMemory } from '../../services/viewMemory';
import { WORKSPACE_CHANGED } from '../realtime/useWorkspaceRealtime';
import { useInvalidation } from '../realtime/useInvalidation';
import { accessApi, Capabilities } from './api';

const noCapabilities: Capabilities = { can_manage: false, can_share: false, can_assign_tasks: false };
const adminNavView = 'admin-navigation';

export function useAccessCapabilities(userId: string) {
  const [checked, setChecked] = useState<{ userId: string; capabilities: Capabilities; error: string }>();
  const current = checked?.userId === userId ? checked : undefined;
  const loading = current === undefined;
  const adminNavPending = loading && readViewMemory(adminNavView, userId, () => false, value => value === true);
  const [revision, refresh] = useInvalidation();
  useEffect(() => {
    const changed = (event: Event) => {
      if ((event as CustomEvent<string[]>).detail.includes('calendar-sharing')) refresh();
    };
    window.addEventListener(WORKSPACE_CHANGED, changed);
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    return () => {
      window.removeEventListener(WORKSPACE_CHANGED, changed);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
    };
  }, [refresh]);
  useEffect(() => {
    const controller = new AbortController();
    accessApi.capabilities(controller.signal).then(value => {
      if (controller.signal.aborted) return;
      writeViewMemory(adminNavView, userId, (value.can_access_admin ?? value.can_manage) === true);
      setChecked({ userId, capabilities: value, error: '' });
    }).catch(reason => {
      if (controller.signal.aborted) return;
      writeViewMemory(adminNavView, userId, false);
      const error = reason instanceof Error ? reason.message : 'Không thể kiểm tra quyền quản trị.';
      setChecked({ userId, capabilities: noCapabilities, error });
    });
    return () => controller.abort();
  }, [userId, revision]);
  return { ...(current?.capabilities ?? noCapabilities), loading, error: current?.error ?? '', adminNavPending, refresh, revision };
}
