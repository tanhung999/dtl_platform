import { FormEvent, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Filter, KeyRound, UserRound } from 'lucide-react';
import { auditApplicationNames } from '../access/auditPresentation';
import { appsApi } from '../apps/api';
import { DatePicker } from '../../components/date-time/DatePicker';
import { parseDateInput } from '../../components/date-time/dateInputUtils';
import { emptyLogFilters, loadLogPage, type LogFilters, type LogPage, type LogTab, type Outcome, type SelectedLog } from './api';
import { outcomeLabels } from './presentation';
import { SystemLogDetails } from './SystemLogDetails';
import { SystemLogTable } from './SystemLogTable';
import './system-log.css';

const tabs = [
  { id: 'users', label: 'Nhật ký người dùng', icon: UserRound },
  { id: 'permissions', label: 'Nhật ký phân quyền', icon: KeyRound },
] as const;

export function SystemLogPage() {
  const [tab, setTab] = useState<LogTab>('users');
  const [draft, setDraft] = useState<LogFilters>(emptyLogFilters), [filters, setFilters] = useState<LogFilters>(emptyLogFilters);
  const [showFilters, setShowFilters] = useState(false);
  const [dateReset, setDateReset] = useState(0);
  const [names, setNames] = useState(auditApplicationNames);
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const [index, setIndex] = useState(0), [retry, setRetry] = useState(0);
  const [snapshot, setSnapshot] = useState<{ key: string; page?: LogPage; error?: string }>();
  const [selected, setSelected] = useState<SelectedLog>();
  const before = cursors[index];
  const key = JSON.stringify([tab, filters, before, retry]);
  const current = snapshot?.key === key ? snapshot : undefined;
  const loading = !current;

  useEffect(() => {
    const controller = new AbortController();
    appsApi.listAdmin(controller.signal).then(apps => {
      if (!controller.signal.aborted) setNames({ ...auditApplicationNames, ...Object.fromEntries(apps.map(app => [app.key, app.display_name])) });
    }).catch(() => { /* Known application names remain available. */ });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    loadLogPage(tab, filters, before, controller.signal).then(page => {
      if (!controller.signal.aborted) setSnapshot({ key, page });
    }).catch(reason => {
      if (!controller.signal.aborted) setSnapshot({ key, error: (reason as Error).message });
    });
    return () => controller.abort();
  }, [key, tab, filters, before]);

  const firstPage = () => { setIndex(0); setCursors([undefined]); };
  const changeTab = (value: LogTab) => { if (value !== tab) { setTab(value); firstPage(); } };
  const apply = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const fromDate = parseDateInput(String(values.get('from_date') ?? ''));
    const toDate = parseDateInput(String(values.get('to_date') ?? ''));
    if (fromDate === null || toDate === null || (fromDate && toDate && fromDate > toDate)) return;
    const nextFilters = { ...draft, from_date: fromDate, to_date: toDate };
    setDraft(nextFilters);
    setFilters(nextFilters);
    firstPage();
  };
  const clear = () => {
    setDraft(emptyLogFilters);
    setFilters(emptyLogFilters);
    setDateReset(value => value + 1);
    firstPage();
  };
  const next = () => {
    const cursor = current?.page?.next_cursor;
    if (!cursor) return;
    setCursors(values => [...values.slice(0, index + 1), cursor]);
    setIndex(index + 1);
  };
  const appName = (value: string | null) => value ? names[value] ?? 'Ứng dụng' : 'Chưa xác định';

  return <div className="admin-card system-log-page">
    <div className="system-log-tabs" role="tablist" aria-label="Loại nhật ký" onKeyDown={event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const value = event.key === 'Home' ? 'users' : event.key === 'End' ? 'permissions' : tab === 'users' ? 'permissions' : 'users';
      changeTab(value);
      document.getElementById(`system-log-tab-${value}`)?.focus();
    }}>
      {tabs.map(({ id, label, icon: Icon }) => <button key={id} id={`system-log-tab-${id}`} type="button" role="tab" aria-selected={tab === id} aria-controls="system-log-panel" tabIndex={tab === id ? 0 : -1} onClick={() => changeTab(id)}>
        <Icon size={17} aria-hidden="true" />{label}
      </button>)}
    </div>
    <div id="system-log-panel" role="tabpanel" aria-labelledby={`system-log-tab-${tab}`}>
      <button type="button" className="btn btn-outline btn-sm system-log-filter-toggle" aria-expanded={showFilters} aria-controls="system-log-filters" onClick={() => setShowFilters(value => !value)}><Filter size={15} aria-hidden="true" />Bộ lọc</button>
      <form id="system-log-filters" className={`system-log-filters${showFilters ? ' is-open' : ''}`} onSubmit={apply}>
        <div className="system-log-filter-grid">
          <label>Ứng dụng<select className="form-input" value={draft.application} onChange={event => setDraft({ ...draft, application: event.target.value })}>
            <option value="">Tất cả ứng dụng</option>
            {Object.entries(names).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          <div className="system-log-date-field"><span>Từ ngày</span><DatePicker key={dateReset} name="from_date" label="Từ ngày" value={draft.from_date} onChange={value => setDraft({ ...draft, from_date: value })} /></div>
          <div className="system-log-date-field"><span>Đến ngày</span><DatePicker key={dateReset} name="to_date" label="Đến ngày" min={draft.from_date || undefined} value={draft.to_date} onChange={value => setDraft({ ...draft, to_date: value })} /></div>
          {tab === 'users' && <label>Kết quả<select className="form-input" value={draft.outcome} onChange={event => setDraft({ ...draft, outcome: event.target.value as Outcome | '' })}>
            <option value="">Tất cả kết quả</option>
            {Object.entries(outcomeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>}
        </div>
        <div className="system-log-filter-actions"><button type="submit" className="btn btn-primary btn-sm">Áp dụng</button><button type="button" className="btn btn-outline btn-sm" onClick={clear}>Xóa bộ lọc</button></div>
      </form>
      <SystemLogTable key={key} tab={tab} page={current?.page} loading={loading} error={current?.error || ''} appName={appName} onSelect={setSelected} onRetry={() => setRetry(value => value + 1)} />
      <footer className="access-pagination system-log-pagination" aria-label="Phân trang nhật ký">
        <button type="button" className="btn btn-outline btn-sm" disabled={index === 0 || loading} onClick={() => setIndex(index - 1)}><ChevronLeft size={16} aria-hidden="true" />Trang trước</button>
        <span>Trang {index + 1}</span>
        <button type="button" className="btn btn-outline btn-sm" disabled={!current?.page?.next_cursor} onClick={next}>Trang sau<ChevronRight size={16} aria-hidden="true" /></button>
      </footer>
    </div>
    {selected && <SystemLogDetails selected={selected} appName={appName} onClose={() => setSelected(undefined)} />}
  </div>;
}
