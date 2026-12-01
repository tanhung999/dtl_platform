import { useEffect, useState } from 'react';
import { Account, AccountPage, accessApi } from '../api';
import { CollectionLoading } from '../../../components/CollectionLoading';
import { AdminAccountRow, AdminAccountSearch } from '../../admin/AdminAccountList';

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
  return <section className="admin-card access-account-card" aria-label="Chọn tài khoản để phân quyền">
    <AdminAccountSearch value={q} disabled={disabled} onChange={value => { setQ(value); setPage(1); }} />
    <div className="admin-account-list-bar">
      <span role="status">{!shortQuery && (data ? `${data.total} tài khoản` : pending ? 'Đang tải…' : '')}</span>
    </div>
    <div className="access-account-list admin-account-items collection-viewport admin-list-viewport" role="region" aria-label="Danh sách tài khoản phân quyền" tabIndex={0}>
      {shortQuery ? <p className="admin-list-message">Nhập ít nhất 2 ký tự để tìm kiếm.</p> : <>
        {error && <div role="alert" className="alert-error"><p>{error}</p><button type="button" className="btn btn-outline btn-sm" onClick={() => setRetry(value => value + 1)}>Thử lại</button></div>}
        {pending && !data && <CollectionLoading label="Đang tải danh sách tài khoản…" />}
        {data?.items.map(account => <AdminAccountRow key={account.id} account={account} selected={selectedId === account.id} disabled={disabled || pending} onSelect={() => onSelect(account)} />)}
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
