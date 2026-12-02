import { GROUPS, sectionById, type GroupId, type SectionDef, type SectionId } from '../../src/features/app/nav';

/**
 * Batch 3 (owner 2026-12-01, G-5): the notebook is a section of its own in the student menu, like the
 * courses or the tasks. The Phase 1 preview's sitemap (src/features/app/nav.ts) stays as approved (G-1);
 * the product adds its own sections here. The notebook sits in «study» after the library.
 */
export type ProductSectionId = SectionId | 'notebook';
export interface ProductSectionDef { id: ProductSectionId; icon: SectionDef['icon']; kind: SectionDef['kind'] }

const NOTEBOOK: ProductSectionDef = { id: 'notebook', icon: 'edit', kind: 'interactive' };

export const PRODUCT_GROUPS: Array<{ id: GroupId; sections: ProductSectionDef[] }> = GROUPS.map((g) => {
  if (g.id !== 'study') return { id: g.id, sections: g.sections };
  const at = g.sections.findIndex((s) => s.id === 'library');
  const sections: ProductSectionDef[] = [...g.sections];
  sections.splice(at < 0 ? sections.length : at + 1, 0, NOTEBOOK);
  return { id: g.id, sections };
});

export const productSection = (id: string): ProductSectionDef | undefined => (id === 'notebook' ? NOTEBOOK : sectionById(id));
