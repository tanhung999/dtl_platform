import './collection-loading.css';

export function CollectionLoading({ label, count = 3, className = '' }: {
  label: string;
  count?: number;
  className?: string;
}) {
  return <div className={`collection-loading ${className}`} role="status">
    <span className="collection-loading-label">{label}</span>
    {Array.from({ length: count }, (_, index) => (
      <span key={index} className="collection-loading-placeholder" aria-hidden="true" />
    ))}
  </div>;
}
