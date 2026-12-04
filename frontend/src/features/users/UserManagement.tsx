import { FormEvent, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Eye, EyeOff, KeyRound, Plus, UserRound, X } from 'lucide-react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { HrmEmployeeNotification, ManagedUser, ManagedUserCreate, ManagedUserUpdate, usersApi } from './api';
import { requestWithTimeout } from '../../services/requestTimeout';
import { sameFields } from '../../services/unchanged';
import { CollectionLoading } from '../../components/CollectionLoading';
import { DraftHrmEmployeeLink, HrmEmployeeLink } from './HrmEmployeeLink';
import { hrmEmployeeApi, type EmployeeProfile } from './hrmEmployeeApi';
import { AdminAccountRow, AdminAccountSearch } from '../admin/AdminAccountList';
import { hrmNotificationParam } from '../dashboard/navigation';

const emptyCreate: ManagedUserCreate = {
  username: '', email: '', full_name: '', password: '', department: '', job_title: '',
  employee_code: '', phone: '', office_location: '',
};

const editableUser = (user: ManagedUser): ManagedUserUpdate => ({
  email: user.email, full_name: user.full_name, department: user.department,
  job_title: user.job_title, employee_code: user.employee_code, phone: user.phone,
  office_location: user.office_location, is_active: user.is_active,
  position_id: user.position_id,
  work_location_id: user.work_location_id,
});

export function UserManagement({ onChanged }: { onChanged: () => void }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const locationKey = useLocation().key;
  const notificationId = searchParams.get(hrmNotificationParam) || undefined;
  const currentNotificationId = useRef(notificationId);
  currentNotificationId.current = notificationId;
  const [notice, setNotice] = useState<HrmEmployeeNotification>();
  const [noticeLoading, setNoticeLoading] = useState(Boolean(notificationId));
  const [noticeError, setNoticeError] = useState('');
  const [noticeRetry, setNoticeRetry] = useState(0);
  const [users, setUsers] = useState<ManagedUser[]>([]), [selected, setSelected] = useState<ManagedUser>();
  const [query, setQuery] = useState(''), [page, setPage] = useState(1), [total, setTotal] = useState(0);
  const [createOpen, setCreateOpen] = useState(false), [create, setCreate] = useState(emptyCreate);
  const [draftProfile, setDraftProfile] = useState<EmployeeProfile | null>(null);
  const [profileToReview, setProfileToReview] = useState<EmployeeProfile | null>(null);
  const [edit, setEdit] = useState<ManagedUserUpdate>();
  const [newPassword, setNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [success, setSuccess] = useState('');
  const [listLoading, setListLoading] = useState(true), [listError, setListError] = useState(''), [retry, setRetry] = useState(0);
  useEffect(() => {
    setNoticeLoading(Boolean(notificationId));
    setNoticeError('');
    setNotice(undefined);
    if (!notificationId) return;

    const controller = new AbortController();
    setSelected(undefined); setEdit(undefined); setCreateOpen(false); setCreate(emptyCreate);
    setDraftProfile(null); setProfileToReview(null); setNewPassword(''); setShowNewPassword(false);
    setError(''); setSuccess('');
    usersApi.hrmNotification(notificationId, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setNotice(result);
      if (result.kind === 'employee_created') {
        setCreate({ ...emptyCreate, ...result.fields });
        setCreateOpen(true);
      } else {
        setSelected(result.account);
        setEdit(editableUser(result.account));
      }
    }).catch(reason => {
      if (!controller.signal.aborted) setNoticeError((reason as Error).message);
    }).finally(() => { if (!controller.signal.aborted) setNoticeLoading(false); });
    return () => controller.abort();
  }, [notificationId, locationKey, noticeRetry]);
  useEffect(() => {
    const controller = new AbortController();
    setListLoading(true);
    setListError('');
    usersApi.list(query, page, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setUsers(result.items);
      setTotal(result.total);
      setSelected(current => {
        if (!current || current !== selected) return current;
        return result.items.find(item => item.id === current.id) ?? current;
      });
    }).catch(reason => {
      if (!controller.signal.aborted) setListError((reason as Error).message);
    }).finally(() => { if (!controller.signal.aborted) setListLoading(false); });
    return () => controller.abort();
  }, [query, page, retry]);
  const clearNotice = () => {
    if (!notificationId) return;
    setNotice(undefined); setNoticeLoading(false); setNoticeError('');
    setSearchParams(current => {
      const params = new URLSearchParams(current);
      params.delete(hrmNotificationParam);
      return params;
    }, { replace: true });
  };
  const choose = (user: ManagedUser) => {
    clearNotice();
    setSelected(user); setEdit(editableUser(user));
    setDraftProfile(null);
    setProfileToReview(null);
    setNewPassword(''); setShowNewPassword(false); setError(''); setSuccess(''); setCreateOpen(false);
  };
  const submitCreate = async (event: FormEvent) => {
    event.preventDefault(); if (busy) return; setBusy(true); setError(''); setSuccess('');
    try {
      const created = await usersApi.create(create, notificationId);
      let message = 'Đã tạo tài khoản hệ thống.';
      let linkError = '';
      if (draftProfile) {
        try {
          const state = await hrmEmployeeApi.status(created.id);
          if (state.current || state.pending) throw new Error('Hồ sơ HRM đã thay đổi. Hãy đối chiếu lại.');
          const result = await hrmEmployeeApi.save(created.id, state, draftProfile);
          message = result.has_hrm_account
            ? 'Đã tạo tài khoản và gắn hồ sơ HRM.'
            : 'Đã tạo tài khoản và lưu hồ sơ chờ gắn qua SSO.';
        } catch (reason) {
          linkError = 'Tài khoản đã được tạo. Kiểm tra lại hồ sơ HRM. ' + (reason as Error).message;
        }
      }
      setPage(1);
      setRetry(value => value + 1);
      if (notificationId === currentNotificationId.current) {
        setCreate(emptyCreate);
        choose(created);
        setSuccess(message);
        setError(linkError);
        if (linkError) setProfileToReview(draftProfile);
      }
      onChanged();
    } catch (reason) {
      if (notificationId === currentNotificationId.current) setError((reason as Error).message);
    } finally { setBusy(false); }
  };
  const submitEdit = async (event: FormEvent) => {
    event.preventDefault(); if (!selected || !edit || busy) return;
    if (sameFields({ ...edit }, { ...editableUser(selected) })) { setError(''); setSuccess('Thông tin chưa thay đổi.'); return; }
    setBusy(true); setError(''); setSuccess('');
    try {
      const updated = await usersApi.update(selected.id, edit, notificationId);
      setUsers(current => current.map(item => item.id === updated.id ? updated : item));
      if (notificationId === currentNotificationId.current) {
        setSelected(updated); setEdit(editableUser(updated)); setSuccess('Đã cập nhật thông tin tài khoản.');
      }
      onChanged();
    } catch (reason) {
      if (notificationId === currentNotificationId.current) setError((reason as Error).message);
    } finally { setBusy(false); }
  };
  const resetPassword = async () => {
    if (!selected || newPassword.length < 8 || busy) return; setBusy(true); setError(''); setSuccess('');
    try { await usersApi.resetPassword(selected.id, newPassword); setNewPassword(''); setSuccess('Đã đặt mật khẩu mới.'); }
    catch (reason) { setError((reason as Error).message); } finally { setBusy(false); }
  };
  const feedback = (success || error) && <div className="user-editor-feedback" aria-live="polite">
    {success && <p className="access-success" role="status"><CheckCircle2 size={17} />{success}</p>}
    {error && <p className="alert-error" role="alert">{error}</p>}
  </div>;
  const hrmOrganization = notice?.kind === 'employee_created'
    ? [notice.employee.department_name, notice.employee.position_name].filter(Boolean).join(' · ')
    : '';
  const noticeProfile = notice && <p className="user-department-warning">
    Hồ sơ HRM <strong>{notice.employee.full_name} ({notice.employee.employee_code})</strong>
    {hrmOrganization && ` · ${hrmOrganization}`}.{' '}
    {notice.kind === 'employee_created' ? 'Kiểm tra thông tin và đặt mật khẩu khởi tạo trước khi tạo tài khoản.'
      : 'Nhân viên đã nghỉ việc. Kiểm tra tài khoản đang mở trước khi tắt trạng thái hoạt động.'}
  </p>;
  return <div className="user-admin-grid">
    <section className="admin-card user-admin-list">
      <AdminAccountSearch value={query} disabled={busy} onChange={value => { setQuery(value); setPage(1); }} />
      <div className="admin-account-list-bar">
        <span role="status">{listLoading ? 'Đang tải…' : listError ? '' : `${total} tài khoản`}</span>
        <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => {
          if (notificationId) { clearNotice(); setCreate(emptyCreate); setDraftProfile(null); }
          setCreateOpen(true); setSelected(undefined); setEdit(undefined); setError(''); setSuccess('');
        }}><Plus size={15} />Tạo tài khoản</button>
      </div>
      <div className="admin-account-items collection-viewport admin-list-viewport" role="region" aria-label="Danh sách tài khoản" tabIndex={0}>
        {listError && <div className="alert-error" role="alert"><p>{listError}</p><button type="button" className="btn btn-outline btn-sm" onClick={() => setRetry(value => value + 1)}>Thử lại</button></div>}
        {listLoading && <CollectionLoading label="Đang tải danh sách tài khoản…" />}
        {!listLoading && !listError && !users.length && <p className="admin-list-message">Không tìm thấy tài khoản phù hợp.</p>}
        {!listLoading && !listError && users.map(user => <AdminAccountRow key={user.id} account={user} selected={selected?.id === user.id} disabled={busy} onSelect={() => choose(user)} />)}
      </div>
      <div className="access-pagination"><button className="btn btn-outline btn-sm" disabled={busy || listLoading || page === 1} onClick={() => setPage(value => value - 1)}>Trước</button><span>Trang {page}</span><button className="btn btn-outline btn-sm" disabled={busy || listLoading || !!listError || page * 20 >= total} onClick={() => setPage(value => value + 1)}>Sau</button></div>
    </section>
    <section className="admin-card user-admin-editor">
      {noticeLoading ? <CollectionLoading label="Đang đối chiếu hồ sơ nhân viên HRM…" /> : noticeError ? <div role="alert" className="alert-error">
        <p>{noticeError}</p><button className="btn btn-outline btn-sm" type="button" onClick={() => setNoticeRetry(value => value + 1)}>Kiểm tra lại</button>
      </div> : createOpen ? <form onSubmit={submitCreate}>
        <div className="user-editor-title"><div><h2>Tạo tài khoản</h2><p>Tài khoản dùng chung cho Platform và các ứng dụng được cấp quyền.</p></div><button type="button" className="icon-btn" disabled={busy} onClick={() => { if (notificationId) setCreate(emptyCreate); clearNotice(); setCreateOpen(false); setDraftProfile(null); }} aria-label="Đóng"><X size={18} /></button></div>
        {noticeProfile}
        {feedback}
        <fieldset disabled={busy} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
          <UserFields mode="create" value={create} onChange={setCreate} />
          <DraftHrmEmployeeLink account={create} profile={draftProfile} onPick={setDraftProfile} disabled={busy} />
        </fieldset>
        <button className="btn btn-primary" disabled={busy}>{busy ? 'Đang tạo…' : draftProfile ? 'Tạo tài khoản và xác nhận hồ sơ' : 'Tạo tài khoản'}</button>
      </form> : selected && edit ? <>
        <form onSubmit={submitEdit}>
          <div className="user-editor-title"><div><h2>{selected.full_name}</h2><p>@{selected.username} · {selected.identity_subject ? 'Đã kích hoạt' : 'Chưa kích hoạt'}</p></div></div>
          {noticeProfile}
          {feedback}
          <UserFields key={[selected.id, selected.position_id, selected.work_location_id, selected.department, selected.job_title].join(':')} mode="edit" username={selected.username} value={edit} onChange={setEdit} />
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Đang lưu…' : 'Lưu thay đổi'}</button>
          <div className="user-password-reset"><div><KeyRound size={18} /><div><strong>Đặt lại mật khẩu</strong><p>Mật khẩu có hiệu lực ngay</p></div></div><div><div className="user-password-input"><input type={showNewPassword ? 'text' : 'password'} minLength={8} maxLength={128} value={newPassword} onChange={event => setNewPassword(event.target.value)} placeholder="Tối thiểu 8 ký tự" /><button type="button" onClick={() => setShowNewPassword(value => !value)} aria-label={showNewPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'} title={showNewPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}>{showNewPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button></div><button type="button" className="btn btn-outline btn-sm" disabled={busy || newPassword.length < 8} onClick={resetPassword}>Đặt mật khẩu</button></div></div>
        </form>
        <HrmEmployeeLink key={selected.id} userId={selected.id} initialProfile={profileToReview} />
      </> : <div className="admin-empty"><UserRound size={34} /><p>Chọn một tài khoản để chỉnh sửa hoặc tạo tài khoản mới.</p></div>}
    </section>
  </div>;
}

type OrgItem = { id: string; name: string; is_active: boolean; department_id?: string; };
type OrgCatalog = { departments: OrgItem[]; positions: OrgItem[]; work_locations: OrgItem[] };
function UserFields({ mode, value, onChange, username }: ({ mode: 'create'; value: ManagedUserCreate; onChange: (value: ManagedUserCreate) => void; username?: never } | { mode: 'edit'; value: ManagedUserUpdate; onChange: (value: ManagedUserUpdate) => void; username: string })) {
  const initial = useRef(value), initialDepartment = useRef('');
  const change = (key: string, next: string | boolean) => onChange({ ...value, [key]: next } as never);
  const changeMany = (next: Record<string, string | boolean>) => onChange({ ...value, ...next } as never);
  const [organization, setOrganization] = useState<OrgCatalog>({ departments: [], positions: [], work_locations: [] });
  const [departmentId, setDepartmentId] = useState('');
  useEffect(() => {
    requestWithTimeout<OrgCatalog>('/api/admin/organization').then(data => {
      setOrganization(data);
      const legacyDepartment = data.departments.find(x => x.name.trim().toLocaleLowerCase('vi-VN') === value.department.trim().toLocaleLowerCase('vi-VN'));
      const position = data.positions.find(x => x.id === value.position_id) || data.positions.find(x => x.department_id === legacyDepartment?.id && x.name.trim().toLocaleLowerCase('vi-VN') === value.job_title.trim().toLocaleLowerCase('vi-VN'));
      initialDepartment.current = position?.department_id || legacyDepartment?.id || '';
      setDepartmentId(initialDepartment.current);
    }).catch(() => { });
  }, []);
  return <div className="user-fields">
    {mode === 'create' && <><label><span>Tên đăng nhập</span><input required minLength={3} maxLength={80} value={value.username} onChange={event => change('username', event.target.value)} /></label><label><span>Mật khẩu khởi tạo</span><input required type="password" minLength={8} maxLength={128} value={value.password} onChange={event => change('password', event.target.value)} /></label></>}
    {mode === 'edit' && <label><span>Tên đăng nhập</span><input value={username} disabled title="Tên đăng nhập không thể thay đổi" /></label>}
    <label><span>Họ và tên</span><input required minLength={2} maxLength={120} value={value.full_name} onChange={event => change('full_name', event.target.value)} /></label><label><span>Email</span><input required type="email" maxLength={120} value={value.email} onChange={event => change('email', event.target.value)} /></label>
    <label><span>Phòng ban</span><select value={departmentId} onChange={event => { if (event.target.value === departmentId) return; const id = event.target.value; setDepartmentId(id); changeMany(id === initialDepartment.current ? { position_id: initial.current.position_id || '', department: initial.current.department, job_title: initial.current.job_title } : { position_id: '', department: organization.departments.find(x => x.id === id)?.name || '', job_title: '' }); }}><option value="">{!initialDepartment.current && value.department ? value.department : 'Chọn phòng ban'}</option>{organization.departments.filter(x => x.is_active || x.id === departmentId).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
    <label><span>Vị trí / chức danh</span><select value={value.position_id ?? ''} onChange={event => { const position = organization.positions.find(x => x.id === event.target.value); changeMany({ position_id: event.target.value, job_title: position?.name || '' }); }} disabled={!departmentId}><option value="">{!initial.current.position_id && value.job_title ? value.job_title : 'Chọn vị trí'}</option>{organization.positions.filter(x => x.id === value.position_id || x.is_active && x.department_id === departmentId).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
    {mode === 'edit' && departmentId !== initialDepartment.current && <p className="user-field-wide user-department-warning">Đổi phòng ban sẽ thu hồi quyền giao việc đã cấp riêng. Quản trị viên cần cấp lại phạm vi phù hợp.</p>}
    <label><span>Mã nhân viên</span><input maxLength={50} value={value.employee_code} onChange={event => change('employee_code', event.target.value)} /></label><label><span>Số điện thoại</span><input maxLength={30} value={value.phone} onChange={event => change('phone', event.target.value)} /></label>
    <label className="user-field-wide"><span>Vị trí làm việc</span><select value={value.work_location_id ?? ''} onChange={event => change('work_location_id', event.target.value)}><option value="">{!initial.current.work_location_id && value.office_location ? value.office_location : 'Chọn nơi làm việc'}</option>{organization.work_locations.filter(x => x.is_active || x.id === value.work_location_id).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
    {mode === 'edit' && <label className="user-check"><input type="checkbox" checked={value.is_active} onChange={event => change('is_active', event.target.checked)} /><span>Tài khoản hoạt động</span></label>}
  </div>;
}
