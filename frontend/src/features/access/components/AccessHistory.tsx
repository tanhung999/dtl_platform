import { useEffect, useState } from 'react';
import { History, Clock, ChevronLeft, ChevronRight } from 'lucide-react';
import { accessApi, AuditPage } from '../api';
import { formatAuditTime, parseAuditEntry } from '../auditPresentation';

export function AccessHistory({ id, targetId, revision }: { id?: string; targetId?: string; revision: number }) {
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const [index, setIndex] = useState(0);
  const [data, setData] = useState<AuditPage>();
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    setCursors([undefined]);
    setIndex(0);
    setData(undefined);
  }, [targetId]);

  const cursor = cursors[index];

  useEffect(() => {
    const controller = new AbortController();
    setPending(true);
    setError('');
    accessApi.history(targetId, cursor, controller.signal)
      .then(value => {
        if (!controller.signal.aborted) setData(value);
      })
      .catch(reason => {
        if (!controller.signal.aborted) setError(reason.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setPending(false);
      });
    return () => controller.abort();
  }, [targetId, revision, cursor, retry]);

  const items = data?.items || [];

  return (
    <section id={id} className="admin-card access-history" aria-busy={pending}>
      <div className="access-history-header">
        <div className="access-history-title-group">
          <h2>
            <History size={16} /> Lịch sử thay đổi{targetId ? ' của tài khoản' : ''}
          </h2>
          <span className="access-history-subtitle">
            Nhật ký phân quyền ứng dụng và thiết lập bảo mật
          </span>
        </div>
        {items.length > 0 && (
          <span className="access-history-counter">
            {items.length} bản ghi trên trang
          </span>
        )}
      </div>

      {pending && !data && (
        <div className="access-history-loading" role="status">
          <Clock size={15} className="spin-slow" />
          <span>Đang cập nhật lịch sử…</span>
        </div>
      )}

      {error && (
        <div className="access-history-error" role="alert">
          <p>{error}</p>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => setRetry(value => value + 1)}>
            Thử lại
          </button>
        </div>
      )}

      {!pending && !error && items.length === 0 && (
        <div className="access-history-empty">
          <History size={26} />
          <p>Chưa có thay đổi nào được ghi nhận cho tài khoản này.</p>
        </div>
      )}

      {!error && items.length > 0 && (
        <ol className="access-history-list">
          {items.map(entry => {
            const info = parseAuditEntry(entry);
            const timeFormatted = formatAuditTime(entry.created_at);
            const isSelf = entry.actor_username === entry.subject_username;

            return (
              <li key={entry.id} className={`access-history-item is-${info.statusType}`}>
                <div className="access-history-col-status">
                  <span className={`access-history-dot is-${info.statusType}`} aria-hidden="true" />
                </div>

                <div className="access-history-col-main">
                  <div className="access-history-row-primary">
                    <span className="access-history-category-tag">{info.category}</span>
                    <strong className="access-history-target-name">{info.target}</strong>
                    <span className={`access-history-status-badge is-${info.statusType}`}>
                      {info.statusText}
                    </span>
                    {info.role && (
                      <span className="access-history-role-badge">{info.role}</span>
                    )}
                    {info.details && (
                      <span className="access-history-detail-badge">{info.details}</span>
                    )}
                  </div>

                  <div className="access-history-row-secondary">
                    <span className="access-history-actor-text">
                      {isSelf ? (
                        <>
                          Bởi <strong>{entry.actor_name}</strong> <span className="access-history-username">(@{entry.actor_username})</span>
                        </>
                      ) : (
                        <>
                          <strong>{entry.actor_name}</strong> <span className="access-history-username">(@{entry.actor_username})</span>
                          <span className="access-history-arrow">→</span>
                          <strong>{entry.subject_name}</strong> <span className="access-history-username">(@{entry.subject_username})</span>
                        </>
                      )}
                    </span>
                  </div>
                </div>

                <div className="access-history-col-time">
                  <Clock size={12} className="access-history-time-icon" />
                  <time dateTime={entry.created_at}>{timeFormatted}</time>
                </div>
              </li>
            );
          })}
        </ol>
      )}

      {(index > 0 || data?.next_cursor) && (
        <div className="access-pagination">
          <button
            type="button"
            className="btn btn-outline btn-sm access-page-btn"
            disabled={pending || index === 0}
            onClick={() => setIndex(value => value - 1)}
          >
            <ChevronLeft size={14} /> Mới hơn
          </button>
          <span className="access-page-indicator">Trang {index + 1}</span>
          <button
            type="button"
            className="btn btn-outline btn-sm access-page-btn"
            disabled={pending || !data?.next_cursor}
            onClick={() => {
              setCursors(values => [...values.slice(0, index + 1), data!.next_cursor!]);
              setIndex(value => value + 1);
            }}
          >
            Cũ hơn <ChevronRight size={14} />
          </button>
        </div>
      )}
    </section>
  );
}
