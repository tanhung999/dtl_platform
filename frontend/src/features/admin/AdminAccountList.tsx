import { Search } from 'lucide-react';

export function AdminAccountSearch({ value, onChange, disabled }: {
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  return <label className="admin-account-search">
    <Search size={15} aria-hidden="true" />
    <input
      aria-label="Tìm tài khoản"
      placeholder="Tìm tên, email, mã nhân viên"
      maxLength={100}
      value={value}
      disabled={disabled}
      onChange={event => onChange(event.target.value)}
    />
  </label>;
}

export function AdminAccountRow({ account, selected, disabled, onSelect }: {
  account: { full_name: string; username: string; email?: string; is_active: boolean };
  selected: boolean;
  disabled: boolean;
  onSelect: () => void;
}) {
  return <button
    type="button"
    disabled={disabled}
    aria-pressed={selected}
    className={selected ? 'is-selected' : undefined}
    onClick={onSelect}
  >
    <span className="access-avatar" aria-hidden="true">{account.full_name.charAt(0).toUpperCase()}</span>
    <span className="admin-account-identity">
      <strong>{account.full_name}</strong>
      <small>@{account.username}{account.email && ` · ${account.email}`}</small>
    </span>
    <span className={`admin-account-status${account.is_active ? ' is-active' : ''}`}>
      {account.is_active ? 'Hoạt động' : 'Đã khóa'}
    </span>
  </button>;
}
