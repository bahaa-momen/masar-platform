import { useEffect } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { PageHeader } from '../../../src/features/app/common';
import { AcademicProvider } from '../courses/AcademicProvider';
import { AcademicGate } from '../courses/parts';
import { Notebook } from './Notebook';
import { useFreeTool } from '../../pricing/FreeLimits';

/** Batch 3 (G-5): #app/notebook — the whole notebook as a section of the menu (search, every course). */
export function ProductNotebook() {
  const { t } = useApp();
  const on = useFreeTool('notebook'); // the owner's «notebook» tool for the free plan: off = she reads what she wrote
  return (
    <AcademicProvider>
      <div className="st-page" data-page="notebook" data-testid="product-notebook">
        <PageHeader title={t('student.nav.notebook')} description={t('product.student.notebook.pageDesc')} />
        {!on && <p className="ui-field__hint" role="note" data-testid="notebook-off">{t('product.student.courses.errors.featureOff')} <a href="#app/subscription">{t('product.pricing.free.upgrade')}</a></p>}
        <AcademicGate>{(data) => <Notebook data={data} full />}</AcademicGate>
      </div>
    </AcademicProvider>
  );
}

/** The old library tab (#app/library/notebook) now opens the notebook's own page. */
export function NotebookMoved() {
  useEffect(() => { window.location.replace('#app/notebook'); }, []);
  return null;
}
