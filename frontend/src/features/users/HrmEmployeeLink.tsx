import { useEffect, useState } from 'react';
import { hrmEmployeeApi, type AccountIdentity, type EmployeeLinkState, type EmployeeProfile } from './hrmEmployeeApi';
import './hrm-employee-link.css';

function AccountCard({ account }: { account: AccountIdentity }) {
  return <div className="hrm-employee-card">
    <strong>Tài khoản Platform</strong>
    <p>{account.full_name.trim() || 'Chưa nhập họ tên'}</p>
    <small>{account.username.trim() ? `@${account.username.trim().toLowerCase()}` : 'Chưa nhập tên đăng nhập'}</small>
    <small>{account.email.trim().toLowerCase() || 'Chưa nhập email đăng nhập'}</small>
  </div>;
}

function ProfileCard({ title, profile }: { title: string; profile: EmployeeProfile | null }) {
  return <div className="hrm-employee-card">
    <strong>{title}</strong>
    {profile ? <>
      <p>{profile.employee_code} · {profile.full_name}</p>
      <small>{profile.email || 'Chưa có email liên hệ'}</small>
      <small>{profile.department_name || 'Chưa có phòng ban'} · {profile.position_name || 'Chưa có chức vụ'}</small>
    </> : <p>Chưa gắn hồ sơ</p>}
  </div>;
}

function ProfilePicker({ currentId, disabled, onPick }: {
  currentId?: string; disabled?: boolean; onPick: (profile: EmployeeProfile) => void;
}) {
  const [q, setQ] = useState('');
  const [offset, setOffset] = useState(0);
  const [items, setItems] = useState<EmployeeProfile[]>([]);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    const timer = window.setTimeout(async () => {
      try {
        const result = await hrmEmployeeApi.list(q, offset, controller.signal);
        if (!controller.signal.aborted) { setItems(result.items); setMore(result.has_more); }
      } catch (reason) {
        if (!controller.signal.aborted) setError((reason as Error).message);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [q, offset]);

  return <div className="hrm-employee-picker">
    <label><span>Tìm hồ sơ theo mã, tên hoặc email</span>
      <input type="search" value={q} maxLength={100} disabled={disabled}
        onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }}
        onChange={event => { setQ(event.target.value); setOffset(0); }} />
    </label>
    {loading ? <p role="status">Đang tìm hồ sơ…</p> : error ? <p className="alert-error" role="alert">{error}</p> : <>
      {items.length ? <ul className="hrm-employee-results">{items.map(profile => {
        const occupied = profile.linked && profile.id !== currentId;
        return <li key={profile.id}>
          <button type="button" disabled={disabled || occupied} onClick={() => onPick(profile)}>
            <strong>{profile.employee_code} · {profile.full_name}</strong>
            <small>{[profile.department_name, profile.position_name].filter(Boolean).join(' · ')}</small>
            {occupied && <small>Đã gắn với tài khoản khác</small>}
          </button>
        </li>;
      })}</ul> : <p>Không tìm thấy hồ sơ phù hợp.</p>}
      {(offset > 0 || more) && <div className="hrm-employee-actions">
        <button type="button" className="btn btn-outline btn-sm" disabled={disabled || offset === 0} onClick={() => setOffset(offset - 20)}>Trước</button>
        <button type="button" className="btn btn-outline btn-sm" disabled={disabled || !more} onClick={() => setOffset(offset + 20)}>Sau</button>
      </div>}
    </>}
  </div>;
}

export function DraftHrmEmployeeLink({ account, profile, onPick, disabled }: {
  account: AccountIdentity; profile: EmployeeProfile | null;
  onPick: (profile: EmployeeProfile | null) => void; disabled: boolean;
}) {
  const [picking, setPicking] = useState(false);
  return <section className="hrm-employee-link" aria-label="Hồ sơ nhân viên HRM">
    <h3>Hồ sơ nhân viên HRM <small>(tùy chọn)</small></h3>
    <div className="hrm-employee-actions">
      <button type="button" className="btn btn-outline btn-sm" disabled={disabled} onClick={() => setPicking(!picking)}>
        {picking ? 'Đóng tìm kiếm' : profile ? 'Chọn hồ sơ khác' : 'Chọn hồ sơ'}
      </button>
      {profile && <button type="button" className="btn btn-outline btn-sm" disabled={disabled} onClick={() => onPick(null)}>Bỏ chọn</button>}
    </div>
    {picking && <ProfilePicker disabled={disabled} onPick={next => { onPick(next); setPicking(false); }} />}
    {profile && <div className="hrm-employee-comparison"><AccountCard account={account} /><ProfileCard title="Hồ sơ được chọn" profile={profile} /></div>}
    {profile && <p>HRM sẽ gắn hồ sơ đã xác nhận khi tạo tài khoản qua SSO.</p>}
  </section>;
}

export function HrmEmployeeLink({ userId, initialProfile }: { userId: string; initialProfile: EmployeeProfile | null }) {
  const [open, setOpen] = useState(Boolean(initialProfile));
  const [picking, setPicking] = useState(false);
  const [state, setState] = useState<EmployeeLinkState>();
  const [choice, setChoice] = useState<EmployeeProfile | null | undefined>(initialProfile ?? undefined);
  const [revision, reload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    hrmEmployeeApi.status(userId, controller.signal).then(result => {
      if (!controller.signal.aborted) setState(result);
    }).catch(reason => {
      if (!controller.signal.aborted) { setState(undefined); setError(reason.message); }
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [userId, open, revision]);

  async function confirm() {
    if (!state || choice === undefined || busy || loading) return;
    setBusy(true);
    setError('');
    setSaved('');
    try {
      const result = await hrmEmployeeApi.save(userId, state, choice);
      setState(result);
      setSaved(choice ? (result.has_hrm_account ? 'Đã gắn hồ sơ nhân viên.' : 'Đã lưu lựa chọn chờ tạo tài khoản HRM.') : 'Đã bỏ gắn hồ sơ.');
      setChoice(undefined);
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return <section className="hrm-employee-link" aria-label="Hồ sơ nhân viên HRM">
    <h3>Hồ sơ nhân viên HRM</h3>
    <div className="hrm-employee-actions">
      <button type="button" className="btn btn-outline btn-sm" disabled={busy} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Thu gọn' : 'Quản lý hồ sơ'}</button>
      {open && <button type="button" className="btn btn-outline btn-sm" disabled={busy || loading} onClick={() => { setChoice(undefined); setSaved(''); reload(value => value + 1); }}>Tải lại</button>}
    </div>
    {open && <>
      {loading && <p role="status">Đang tải liên kết hồ sơ…</p>}
      {error && <p className="alert-error" role="alert">{error}</p>}
      {saved && <p role="status">{saved}</p>}
      {state && <>
        <div className="hrm-employee-comparison">
          <AccountCard account={state.account} />
          <ProfileCard title="Hồ sơ đang gắn" profile={state.current} />
          {state.pending?.profile && <ProfileCard title="Hồ sơ đã chọn trước" profile={state.pending.profile} />}
          {choice !== undefined && <ProfileCard title="Hồ sơ sau xác nhận" profile={choice} />}
        </div>
        {state.pending?.issue && <p role="status">{state.pending.issue}</p>}
        {!state.has_hrm_account && <p>{state.pending ? 'Lựa chọn đang chờ tài khoản HRM được tạo qua SSO.' : 'Có thể lưu hồ sơ trước khi tài khoản HRM được tạo.'}</p>}
        <div className="hrm-employee-actions">
          <button type="button" className="btn btn-outline btn-sm" disabled={busy || loading} onClick={() => setPicking(!picking)}>{picking ? 'Đóng tìm kiếm' : 'Chọn hồ sơ'}</button>
          {(state.current || state.pending) && <button type="button" className="btn btn-outline btn-sm" disabled={busy || loading} onClick={() => { setChoice(null); setPicking(false); }}>{state.current ? 'Bỏ gắn hồ sơ' : 'Hủy lựa chọn chờ'}</button>}
        </div>
        {picking && <ProfilePicker currentId={state.current?.id} disabled={busy || loading} onPick={profile => { setChoice(profile); setPicking(false); setSaved(''); }} />}
        {choice !== undefined && <div className="hrm-employee-actions">
          <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={() => setChoice(undefined)}>Hủy thao tác</button>
          <button type="button" className="btn btn-primary btn-sm" disabled={busy || loading} onClick={() => void confirm()}>{busy ? 'Đang xác nhận…' : choice ? 'Xác nhận hồ sơ' : 'Xác nhận bỏ gắn'}</button>
        </div>}
      </>}
    </>}
  </section>;
}
