import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge } from '../../../src/components/ui';
import { formatNumber } from '../../../src/lib/format';
import { appHref } from '../../../src/features/app/nav';
import type { AcademicData } from '../courses/api';
import './assistant.css';

const G = 'product.student.assistant.gen';

/** Phase 9C — the permanent label on a generated card or question (Q-70 a), with its source. */
export function AiOrigin({ item, files }: { item: { origin?: 'manual' | 'ai'; sourceFileId?: string | null; sourcePage?: number | null }; files: AcademicData['files'] }) {
  const { t, fmt } = useApp();
  if (item.origin !== 'ai') return null;
  const f = item.sourceFileId ? files.find((x) => x.id === item.sourceFileId) : null;
  return (
    <span className="as-origin" data-testid="ai-origin">
      <Badge tone="gold">{t(`${G}.generated`)}</Badge>
      {f && <a className="st-small" href={appHref('library', 'file', f.id, String(item.sourcePage ?? 1))}><bdi>{f.name}</bdi>{item.sourcePage ? ` · ${t(`${G}.page`, { n: formatNumber(item.sourcePage, fmt) })}` : ''}</a>}
    </span>
  );
}
