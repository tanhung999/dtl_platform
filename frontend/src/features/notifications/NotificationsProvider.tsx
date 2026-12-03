import { CalendarNoteModal } from '../note-scheduling/CalendarNoteModal';
import { EventModal } from '../calendar/components/EventModal';
import { CalendarEvent } from '../calendar/types';
import { calendarApi } from '../calendar/api';
import { eventDate } from '../calendar/dateUtils';
import { useLatestRequest } from '../../services/useLatestRequest';
import { appsApi } from '../apps/api';
import { createContext, ReactNode, useContext, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { adminRoutes, hrmNotificationParam } from '../dashboard/navigation';
import { useTasks } from '../tasks/context/TasksContext';
import { useInvalidation } from '../realtime/useInvalidation';
import { WORKSPACE_CHANGED } from '../realtime/useWorkspaceRealtime';
import { notificationsApi } from './api';
import { NotificationItem, NotificationSummary } from './types';
import './notifications.css';
interface State {
  userId: string; summary?: NotificationSummary; error: string; revision: number; busyIds: string[];
  refresh: () => void; state: (item: NotificationItem, payload: { read?: boolean; dismissed?: boolean }) => Promise<void>;
  snooze: (item: NotificationItem) => Promise<void>; readAll: () => Promise<void>; open: (item: NotificationItem) => Promise<void>;
}
const Context = createContext<State | null>(null);
export function NotificationsProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const tasks = useTasks();
  const navigate = useNavigate();
  const [noteId, setNoteId] = useState<string>(), [event, setEvent] = useState<CalendarEvent>();
  const opening = useLatestRequest();
  const closeEditor = () => { opening.cancel(); setNoteId(undefined); setEvent(undefined); };
  const changedCalendar = () => window.dispatchEvent(new CustomEvent(WORKSPACE_CHANGED, { detail: ['calendar', 'notifications'] }));
  const [summary, setSummary] = useState<NotificationSummary>(), [error, setError] = useState('');
  const [revision, refresh] = useInvalidation(), [busyIds, setBusyIds] = useState<string[]>([]);
  const busy = useRef(new Set<string>());
  useEffect(() => {
    let onlineTimer: ReturnType<typeof setTimeout>;
    const change = (event: Event) => { if ((event as CustomEvent<string[]>).detail.includes('notifications')) refresh(); };
    const online = () => { clearTimeout(onlineTimer); onlineTimer = setTimeout(refresh, Math.random() * 2000); };
    window.addEventListener(WORKSPACE_CHANGED, change); window.addEventListener('focus', refresh); window.addEventListener('online', online);
    return () => { clearTimeout(onlineTimer); window.removeEventListener(WORKSPACE_CHANGED, change); window.removeEventListener('focus', refresh); window.removeEventListener('online', online); };
  }, [refresh]);
  useEffect(() => {
    const controller = new AbortController();
    notificationsApi.summary(controller.signal).then(value => { if (!controller.signal.aborted) { setSummary(value); setError(''); } })
      .catch(reason => { if (!controller.signal.aborted) setError(reason.message); });
    return () => controller.abort();
  }, [revision, userId]);
  const mutate = async (id: string, action: () => Promise<void>) => {
    if (busy.current.has(id)) return;
    busy.current.add(id); setBusyIds([...busy.current]);
    try { await action(); } finally { busy.current.delete(id); setBusyIds([...busy.current]); refresh(); }
  };
  return <Context.Provider value={{ userId, summary, error, revision, busyIds, refresh,
    state: (item, payload) => mutate(item.id, () => notificationsApi.state(item.id, payload)),
    snooze: item => mutate(item.id, () => notificationsApi.snooze(item.id)),
    readAll: () => summary ? mutate('all', () => notificationsApi.readAll(summary.server_now)) : Promise.resolve(),
    open: async item => {
      if (busy.current.has(item.id)) return;
      const controller = opening.start();
      await mutate(item.id, async () => {
        await notificationsApi.state(item.id, { read: true });
        if (item.state === 'deleted') return;
        const destination = await notificationsApi.destination(item.id);
        if (controller.signal.aborted) return;
        setNoteId(undefined); setEvent(undefined);
        if (destination.note_id) setNoteId(destination.note_id);
        else if (destination.event_id) {
          const value = await calendarApi.get(destination.event_id, controller.signal);
          if (!controller.signal.aborted) setEvent(value);
        }
        else if (destination.calendar_owner_id) window.dispatchEvent(new CustomEvent('calendar:open-shared', { detail: destination.calendar_owner_id }));
        else if (destination.task_id) await tasks.openTask(destination.task_id, controller.signal);
        else if (destination.hrm_employee_notification_id) {
          const params = new URLSearchParams({ [hrmNotificationParam]: destination.hrm_employee_notification_id });
          navigate(`${adminRoutes.users}?${params}`);
        }
        else if (destination.target_app) {
          const session = await appsApi.launchSubApp(destination.target_app, 15000, destination.action_path || '/');
          if (!controller.signal.aborted) window.location.assign(session.launch_url);
        }
      });
    },
  }}>{children}
    {noteId && <CalendarNoteModal key={noteId} noteId={noteId} onClose={closeEditor} />}
    {event && <EventModal key={event.id} event={event} draft={{ date: eventDate(event.starts_at) }} onClose={closeEditor}
      onSave={async (payload, id) => { await calendarApi.update(id!, payload); changedCalendar(); }}
      onDelete={async (id, updatedAt) => { await calendarApi.remove(id, updatedAt); changedCalendar(); }} />}
  </Context.Provider>;
}
export function useNotifications() { const value = useContext(Context); if (!value) throw new Error('NotificationsProvider is required.'); return value; }
