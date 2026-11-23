import { useEffect, useState } from 'react';
import { Badge, Card, Table } from '../../src/components/ui';
import { formatNumber } from '../../src/lib/format';
import { useAdminText } from '../../src/features/admin/ui';
import { useProductAuth } from '../auth/ProductAuth';

/**
 * Phase 13E (Q-140 a), product only, owner only (settings.manage): the app's unexpected errors of the
 * last 7 days, grouped by message — where, how many times, how many accounts, the app version. No
 * account is named. For anyone else the database refuses and the card is not shown at all.
 */
const E = 'product.admin.errors';
type Group = { message: string; area: string; n: number; users: number; last: string; page: string; version: string };
type Data = { week: number; groups: Group[] };

export function ClientErrors() {
  const { t, fmt, when } = useAdminText();
  const { client } = useProductAuth();
  const [d, setD] = useState<Data | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void (async () => {
      const { data, error } = await client.rpc('admin_client_errors');
      if (live) setD(error || !data ? null : (data as Data));
    })();
    return () => { live = false; };
  }, [client]);
  if (d === undefined || d === null) return null;
  const n = (v: number) => formatNumber(Number(v ?? 0), fmt);
  return (
    <Card title={t(`${E}.title`)} meta={t(`${E}.meta`)} headingLevel={2}>
      <div data-testid="client-errors" data-week={d.week}>
        {d.groups.length === 0 ? (
          <p className="ad-small ad-muted">{t(`${E}.none`)}</p>
        ) : (
          <>
            <p className="ad-small">{t(`${E}.week`, { n: n(d.week) })}</p>
            <Table caption={t(`${E}.title`)} rowKey={(r) => `${r.area}|${r.message}`} rows={d.groups}
              columns={[
                { key: 'message', header: t(`${E}.message`), render: (r) => <span dir="ltr" className="ad-small">{r.message}</span> },
                { key: 'where', header: t(`${E}.where`), render: (r) => <><Badge tone="neutral">{t(`${E}.areas.${r.area}`)}</Badge> <span dir="ltr" className="ad-small ad-muted">{r.page || '/'}</span></> },
                { key: 'n', header: t(`${E}.times`), render: (r) => n(r.n) },
                { key: 'users', header: t(`${E}.accounts`), render: (r) => n(r.users) },
                { key: 'last', header: t(`${E}.last`), render: (r) => <>{when(r.last)} <span dir="ltr" className="ad-small ad-muted">{r.version}</span></> },
              ]} />
          </>
        )}
        <p className="ad-small ad-muted">{t(`${E}.note`)}</p>
      </div>
    </Card>
  );
}
