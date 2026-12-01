import { appsApi, EnterpriseApp } from './api';
import { FeatureIcon } from '../../components/FeatureIcon';
import { CollectionLoading } from '../../components/CollectionLoading';
import { FeatureIconName, featureIcons } from '../../assets/featureIcons';
import { useEffect, useState } from 'react';
import { ArrowUpRight, ExternalLink, LayoutGrid } from 'lucide-react';
import { applicationHomePath } from './navigation';
import { getSessionKey } from '../../services/api';
import { readViewMemory, writeViewMemory } from '../../services/viewMemory';

const iconName = (value: string): FeatureIconName => Object.prototype.hasOwnProperty.call(featureIcons, value) ? value as FeatureIconName : 'platform';

type ApplicationCard = Pick<EnterpriseApp, 'key' | 'display_name' | 'icon_key' | 'icon_url'>;
type CatalogSnapshot = { session: string; userId: string; items: ApplicationCard[] };
const catalogView = 'application-catalog';
let appsCache: CatalogSnapshot | undefined;

function isCatalog(value: unknown): value is ApplicationCard[] {
  return Array.isArray(value) && value.every(item => item && typeof item.key === 'string'
    && typeof item.display_name === 'string' && typeof item.icon_key === 'string'
    && (item.icon_url == null || typeof item.icon_url === 'string'));
}

export function AppLauncherWidget({ userId, results, detailed = false, onOpenAll }: {
  userId: string; results?: EnterpriseApp[]; detailed?: boolean; onOpenAll?: () => void;
}) {
  const session = getSessionKey();
  const [snapshot, setApps] = useState<CatalogSnapshot | undefined>(() => {
    if (results) return undefined;
    if (appsCache?.session === session && appsCache.userId === userId) return appsCache;
    const items = readViewMemory<ApplicationCard[] | null>(catalogView, userId, () => null, isCatalog);
    return items === null ? undefined : { session, userId, items };
  });
  const catalog = results ?? (snapshot?.session === session && snapshot.userId === userId ? snapshot.items : undefined);
  const apps = catalog ?? [];
  const [loading, setLoading] = useState(!results);
  const [errorMessage, setErrorMessage] = useState('');
  const [readyLink, setReadyLink] = useState<{ url: string; name: string }>();
  const [retry, setRetry] = useState(0);
  const scrollableCatalog = detailed && !results;
  useEffect(() => {
    if (results) return;
    let active = true;
    setLoading(true);
    setErrorMessage('');
    appsApi.listMine()
      .then(result => {
        if (!active || getSessionKey() !== session) return;
        const items = result.map(({ key, display_name, icon_key, icon_url }) => ({ key, display_name, icon_key, icon_url }));
        appsCache = { session, userId, items };
        writeViewMemory(catalogView, userId, items);
        setApps(appsCache);
      })
      .catch(reason => { if (active) setErrorMessage(reason instanceof Error ? reason.message : 'Không thể tải danh sách ứng dụng.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [session, userId, results, retry]);
  const handleLaunch = (app: ApplicationCard) => {
    setErrorMessage(''); setReadyLink(undefined);
    const params = new URLSearchParams({
      app: app.key,
      name: app.display_name,
      return_to: applicationHomePath(app.key),
    });
    const url = `/applications/connect?${params.toString()}`;
    const tab = window.open(url, '_blank');
    if (tab) tab.opener = null;
    else setReadyLink({ url, name: app.display_name });
  };
  return <section className={`glass-panel widget-box enterprise-apps${detailed ? ' is-detailed' : ''}`} aria-label="Ứng dụng doanh nghiệp">
    <div className="widget-header"><div className="widget-title"><LayoutGrid size={19} className="widget-title-icon" /><span>Ứng dụng doanh nghiệp</span></div>
      {onOpenAll && <button type="button" className="workspace-text-link" onClick={onOpenAll}>Xem tất cả <ArrowUpRight size={16} /></button>}
    </div>
    {readyLink && <p role="status">Trình duyệt chưa mở tab mới. <a className="workspace-text-link" href={readyLink.url} target="_blank" rel="noopener noreferrer">Mở {readyLink.name} <ExternalLink size={14} /></a></p>}
    <div className={scrollableCatalog ? 'collection-viewport enterprise-app-viewport' : undefined} tabIndex={scrollableCatalog ? 0 : undefined} role={scrollableCatalog ? 'region' : undefined} aria-label={scrollableCatalog ? 'Danh sách ứng dụng' : undefined}>
      {errorMessage && <div className="alert-error" role="alert">{errorMessage} <button type="button" className="btn btn-outline btn-sm" onClick={() => setRetry(value => value + 1)}>Thử lại</button></div>}
      {loading && !catalog ? <CollectionLoading className="enterprise-app-grid" label="Đang tải ứng dụng…" count={scrollableCatalog ? 4 : 3} /> : <div className="enterprise-app-grid">{apps.map(app => (
        <button type="button" key={app.key} className="enterprise-app-card" aria-label={`Mở ${app.display_name}`} title={app.display_name} onClick={() => handleLaunch(app)}>
          {app.icon_url ? <img className="feature-icon" src={app.icon_url} alt="" aria-hidden="true" width={66} height={66} /> : <FeatureIcon name={iconName(app.icon_key)} size={66} />}
          <strong>{app.display_name}</strong>
          <ArrowUpRight size={15} className="enterprise-app-arrow" aria-hidden="true" />
        </button>
      ))}</div>}
      {(!loading || catalog) && !errorMessage && !apps.length && <p className="workspace-empty">Chưa có ứng dụng phù hợp.</p>}
    </div>
  </section>;
}
