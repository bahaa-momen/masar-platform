import { useEffect, useState } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { Card } from '../../src/components/ui';
import { useProductAuth } from '../auth/ProductAuth';
import './announcements.css';

/**
 * Phase 8C (Q-63, amended by the owner): the student's profile picture on her account card, for
 * staff holding users.view (the storage policy decides; nobody else gets a link). Only the picture —
 * no academic content. A short-lived signed link, never stored.
 */
const S = 'product.admin.avatar';

export function StudentAvatar({ studentId }: { studentId: string }) {
  const { t } = useApp();
  const { client } = useProductAuth();
  const [url, setUrl] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    setUrl(undefined);
    void (async () => {
      const { data, error } = await client.storage.from('avatars').createSignedUrl(`${studentId}/avatar`, 600);
      if (live) setUrl(error || !data?.signedUrl ? null : data.signedUrl);
    })();
    return () => { live = false; };
  }, [client, studentId]);
  return (
    <Card title={t(`${S}.title`)} headingLevel={2} data-testid="student-avatar" data-has={url ? 'true' : 'false'}>
      {url === undefined ? <p className="ad-small ad-muted">{t(`${S}.loading`)}</p>
        : url ? <img src={url} alt={t(`${S}.alt`)} width={96} height={96} className="ad-avatar" data-testid="student-avatar-img" />
        : <p className="ad-small ad-muted">{t(`${S}.none`)}</p>}
    </Card>
  );
}
