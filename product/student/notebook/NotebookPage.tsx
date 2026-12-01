import { useEffect } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { PageHeader } from '../../../src/features/app/common';
import { AcademicProvider } from '../courses/AcademicProvider';
import { AcademicGate } from '../courses/parts';
import { Notebook } from './Notebook';

/** Batch 3 (G-5): #app/notebook — the whole notebook as a section of the menu (search, every course). */
export function ProductNotebook() {
  const { t } = useApp();
  return (
    <AcademicProvider>
      <div className="st-page" data-page="notebook" data-testid="product-notebook">
        <PageHeader title={t('student.nav.notebook')} description={t('product.student.notebook.pageDesc')} />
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
