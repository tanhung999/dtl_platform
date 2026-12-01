import { useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';
import { useDialogDismiss } from '../../components/useDialogDismiss';
import { auditApplicationKey, formatAuditTime, parseAuditEntry } from '../access/auditPresentation';
import type { SelectedLog } from './api';
import { describeLogClient } from './clientPresentation';
import { auditFields, auditSource, describeActivity } from './presentation';

function Facts({ fields }: { fields: { label: string; value: string }[] }) {
  return <dl className="system-log-facts">{fields.map(({ label, value }) => (
    <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
  ))}</dl>;
}

function ConnectionDetails({ entry }: { entry: SelectedLog['entry'] }) {
  const client = describeLogClient(entry);
  return <section className="system-log-detail-section">
    <h3>Thiết bị và kết nối</h3>
    <Facts fields={[
      { label: 'Địa chỉ IP', value: client.ip },
      { label: 'Trình duyệt', value: client.browser },
      { label: 'Hệ điều hành', value: client.system },
      { label: 'Thiết bị', value: client.device },
    ]} />
    {entry.user_agent && <details className="system-log-browser-details">
      <summary>Thông tin trình duyệt gửi</summary><p>{entry.user_agent}</p>
    </details>}
  </section>;
}

export function SystemLogDetails({ selected, appName, onClose }: {
  selected: SelectedLog;
  appName: (key: string | null) => string;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const dismiss = useDialogDismiss(onClose);
  useEffect(() => {
    const opener = document.activeElement;
    const node = dialog.current;
    node?.showModal();
    return () => { node?.close(); if (opener instanceof HTMLElement) opener.focus({ preventScroll: true }); };
  }, []);
  const time = { label: 'Thời gian', value: `${formatAuditTime(selected.entry.created_at, true)} (UTC+7)` };

  let details;
  if (selected.tab === 'users') {
    const entry = selected.entry;
    const description = describeActivity(entry);
    const fields = [time,
      { label: 'Tài khoản', value: entry.full_name && entry.username ? `${entry.full_name} · @${entry.username}` : entry.full_name || entry.username || 'Chưa xác định' },
      { label: 'Ứng dụng', value: appName(entry.application_key) },
      { label: 'Hoạt động', value: description.operation },
      { label: 'Kết quả', value: description.outcome },
      { label: 'Nguồn ghi nhận', value: description.source },
    ];
    if (entry.actor_username) fields.push({ label: 'Người thực hiện', value: `@${entry.actor_username}` });
    if (description.reason) fields.push({ label: 'Lý do', value: description.reason });
    details = <section className="system-log-detail-section"><h3>Sự kiện</h3><Facts fields={fields} /></section>;
  } else {
    const entry = selected.entry;
    const description = parseAuditEntry(entry);
    const before = auditFields(entry, 'before', selected.labels);
    const after = auditFields(entry, 'after', selected.labels);
    const fields = [time,
      { label: 'Người thực hiện', value: `${entry.actor_name} · @${entry.actor_username}` },
      { label: 'Tài khoản', value: `${entry.subject_name} · @${entry.subject_username}` },
      { label: 'Phạm vi', value: appName(auditApplicationKey(entry)) },
      { label: 'Thao tác', value: `${description.target} · ${description.statusText}` },
      { label: 'Nguồn ghi nhận', value: auditSource(entry) },
    ];
    if (description.details) fields.push({ label: 'Nội dung', value: description.details });
    details = <section className="system-log-detail-section"><h3>Thay đổi quyền</h3><Facts fields={fields} />{(before.length > 0 || after.length > 0) && (
      <div className="system-log-comparison">
        <section><h3>Trước</h3>{before.length ? <Facts fields={before} /> : <p>Chưa ghi nhận</p>}</section>
        <section><h3>Sau</h3>{after.length ? <Facts fields={after} /> : <p>Chưa ghi nhận</p>}</section>
      </div>
    )}</section>;
  }

  return <dialog ref={dialog} className="system-log-drawer" aria-labelledby={title} {...dismiss}>
    <header><h2 id={title}>Chi tiết nhật ký</h2><button type="button" className="icon-btn" aria-label="Đóng chi tiết" onClick={onClose}><X size={20} /></button></header>
    <div className="system-log-detail-body">{details}<ConnectionDetails entry={selected.entry} /></div>
  </dialog>;
}
