import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import { Account, AccountPage, accessApi } from '../api';
import { CollectionLoading } from '../../../components/CollectionLoading';

export function AccessAccountList({ selectedId, onSelect, disabled, revision }: {
  selectedId?:string; onSelect:(account:Account)=>void; disabled:boolean; revision:number;
}) {
  const [q,setQ]=useState(''),[page,setPage]=useState(1);
  const [saved,setSaved]=useState<{key:string;page:AccountPage}>(),[pending,setPending]=useState(true),[error,setError]=useState('');
  const [retry,setRetry]=useState(0),key=`${q.trim()}:${page}`;
  useEffect(()=>{
    if(q.trim().length===1){setPending(false);return;}
    const controller=new AbortController();setPending(true);setError('');
    const timer=setTimeout(()=>accessApi.list(q,page,controller.signal).then(value=>{if(!controller.signal.aborted)setSaved({key,page:value});}).catch(reason=>{if(!controller.signal.aborted)setError(reason.message);}).finally(()=>{if(!controller.signal.aborted)setPending(false);}),q.trim()?300:0);
    return()=>{clearTimeout(timer);controller.abort();};
  },[key,revision,retry]);
  const data=saved?.key===key?saved.page:undefined;
  const shortQuery = q.trim().length === 1;
  return <section className="admin-card access-account-card" aria-labelledby="access-account-heading"><h2 id="access-account-heading">Tài khoản</h2>
    <label className="calendar-field"><span><Search size={14}/> Tìm tài khoản</span><input className="form-input" disabled={disabled} maxLength={100} value={q} onChange={e=>{setQ(e.target.value);setPage(1);}} placeholder="Nhập ít nhất 2 ký tự tên hoặc tài khoản"/></label>

    <div className="admin-list-status" role="status">{!shortQuery && (data ? `${data.total} tài khoản` : pending ? 'Đang tải…' : '')}</div>
    <div className="sharing-account-results access-account-list collection-viewport admin-list-viewport" role="region" aria-label="Danh sách tài khoản phân quyền" tabIndex={0}>
      {shortQuery ? <p className="admin-list-message">Nhập ít nhất 2 ký tự để tìm kiếm.</p> : <>
        {error && <div role="alert" className="alert-error"><p>{error}</p><button type="button" className="btn btn-outline btn-sm" onClick={() => setRetry(value => value + 1)}>Thử lại</button></div>}
        {pending && !data && <CollectionLoading label="Đang tải danh sách tài khoản…" />}
        {data?.items.map(account => <button type="button" key={account.id} disabled={disabled || pending} aria-pressed={selectedId === account.id} className={selectedId === account.id ? 'is-selected' : ''} onClick={() => onSelect(account)}>
          <span className="access-account-identity"><strong>{account.full_name}</strong><small>@{account.username}</small></span>
          <span className={`access-status ${account.is_active ? 'is-enabled' : ''}`}>{account.is_active ? 'Hoạt động' : 'Đã khóa'}</span>
        </button>)}
        {data && !data.items.length && <p className="admin-list-message">Không tìm thấy tài khoản phù hợp.</p>}
      </>}
    </div>
    <div className="access-pagination">
      <button type="button" className="btn btn-outline btn-sm" disabled={disabled || pending || shortQuery || page === 1} onClick={() => setPage(value => value - 1)}>Trước</button>
      <span>Trang {page}</span>
      <button type="button" className="btn btn-outline btn-sm" disabled={disabled || pending || shortQuery || !data?.has_more} onClick={() => setPage(value => value + 1)}>Sau</button>
    </div>
  </section>;
}
