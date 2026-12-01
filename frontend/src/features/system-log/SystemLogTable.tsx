import { ChevronRight } from 'lucide-react';
import { CollectionLoading } from '../../components/CollectionLoading';
import { auditApplicationKey, formatAuditTime, parseAuditEntry } from '../access/auditPresentation';
import type { LogPage, LogTab, SelectedLog } from './api';
import { describeActivity } from './presentation';

const columns = {
  users: ['Thời gian', 'Tài khoản', 'Ứng dụng', 'Hoạt động', 'Kết quả'],
  permissions: ['Thời gian', 'Người thực hiện', 'Tài khoản', 'Phạm vi', 'Thao tác'],
};

function Identity({ name, username }: { name: string | null; username: string | null }) {
  return <span className="system-log-identity"><strong>{name || username || 'Chưa xác định'}</strong>{username && <small>@{username}</small>}</span>;
}

function RowAction({ onClick }: { onClick: () => void }) {
  return <td className="system-log-row-action"><button type="button" className="icon-btn" aria-label="Xem chi tiết" onClick={event => {
    event.stopPropagation(); onClick();
  }}><ChevronRight size={17} aria-hidden="true" /></button></td>;
}

export function SystemLogTable({ tab, page, loading, error, appName, onSelect, onRetry }: {
  tab: LogTab;
  page?: LogPage;
  loading: boolean;
  error: string;
  appName: (key: string | null) => string;
  onSelect: (entry: SelectedLog) => void;
  onRetry: () => void;
}) {
  return <div className="collection-viewport system-log-viewport" role="region" aria-label="Danh sách nhật ký" tabIndex={0}>
    <table className={`system-log-table is-${tab}`}>
      <thead><tr>{columns[tab].map(label => <th key={label} scope="col">{label}</th>)}<th scope="col" className="system-log-action-heading"><span className="collection-loading-label">Chi tiết</span></th></tr></thead>
      <tbody>
        {(loading || error || !page?.items.length) && <tr className="system-log-table-state"><td colSpan={6}>
          {loading ? <CollectionLoading label="Đang tải nhật ký…" count={4} /> : error ? (
            <div className="alert-error" role="alert"><p>{error}</p><button type="button" className="btn btn-outline btn-sm" onClick={onRetry}>Thử lại</button></div>
          ) : <p className="admin-list-message" role="status">Chưa có bản ghi phù hợp.</p>}
        </td></tr>}
        {page?.tab === 'users' && page.items.map(entry => {
          const description = describeActivity(entry);
          const open = () => onSelect({ tab: 'users', entry });
          return <tr className="system-log-record" key={entry.id} onClick={open}>
            <td data-label="Thời gian"><time dateTime={entry.created_at}>{formatAuditTime(entry.created_at)}</time></td>
            <td data-label="Tài khoản"><Identity name={entry.full_name} username={entry.username} />{entry.client_ip && <small className="system-log-ip">IP {entry.client_ip}</small>}</td>
            <td data-label="Ứng dụng">{appName(entry.application_key)}</td>
            <td data-label="Hoạt động">{description.operation}</td>
            <td data-label="Kết quả"><span className={`system-log-status is-${entry.outcome}`}>{description.outcome}</span>
              {entry.outcome !== 'success' && <span className="system-log-operation">{description.reason}</span>}</td>
            <RowAction onClick={open} />
          </tr>;
        })}
        {page?.tab === 'permissions' && page.items.map(entry => {
          const description = parseAuditEntry(entry);
          const application = auditApplicationKey(entry);
          const open = () => onSelect({ tab: 'permissions', entry, labels: page.labels?.[application] });
          return <tr className="system-log-record" key={entry.id} onClick={open}>
            <td data-label="Thời gian"><time dateTime={entry.created_at}>{formatAuditTime(entry.created_at)}</time></td>
            <td data-label="Người thực hiện"><Identity name={entry.actor_name} username={entry.actor_username} />{entry.client_ip && <small className="system-log-ip">IP {entry.client_ip}</small>}</td>
            <td data-label="Tài khoản"><Identity name={entry.subject_name} username={entry.subject_username} /></td>
            <td data-label="Phạm vi">{appName(application)}</td>
            <td data-label="Thao tác"><span className={`system-log-status is-${description.statusType}`}>{description.statusText}</span><span className="system-log-operation">{description.target}</span></td>
            <RowAction onClick={open} />
          </tr>;
        })}
      </tbody>
    </table>
  </div>;
}
