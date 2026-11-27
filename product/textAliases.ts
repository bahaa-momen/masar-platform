/**
 * Preview-worded keys ("in this preview…", "simulation") → product wording, for shared screens
 * that appear unchanged in the real product. Both texts live in src/i18n/{ar,en}.json.
 */
export const PRODUCT_TEXT_ALIASES: Record<string, string> = {
  'public.footer.preview': 'product.alias.footer',
  'auth.forgot.simNote': 'product.alias.forgotNote',
  'auth.account.signedOut': 'product.alias.signedOut',
  'auth.account.suspended.reasonGeneric': 'product.alias.reasonGeneric',
  'auth.account.app.desc': 'product.alias.appDesc',
  'auth.account.readOnly.exportNote': 'product.alias.exportNote',
  'auth.account.readOnly.appNote': 'product.alias.readOnlyAppNote',
  'auth.account.locked.deleteDesc': 'product.alias.deleteDesc',
  'student.sub.realClock': 'product.alias.realClock',
  'student.sub.actionsDesc': 'product.alias.subActions',
  'admin.students.addNote': 'product.alias.studentAddNote',
  'admin.staff.serverNote': 'product.alias.staffServerNote',
  'admin.settings.desc': 'product.alias.settingsDesc',
  'admin.students.notFoundDesc': 'product.alias.studentNotFound',
  'admin.support.replySent': 'product.alias.replySent',
  'admin.students.desc': 'product.alias.studentsDesc',
  // 13I: the Contact page's banner still spoke of "Phase 10"
  'admin.contact.publicNote': 'product.alias.contactNote',
  // Public website (W-3, 2026-11-17): the product's tagline
  'public.titles.home': 'product.alias.homeTitle',
  'app.tagline': 'product.alias.tagline',
  // 13L (owner, 2026-11-27): expiry → back to the free plan, never "read only" (the preview keeps its wording)
  'states.expiringDesc': 'product.alias.expiringDesc',
  'student.access.expiringDesc': 'product.alias.studentExpiringDesc',
  'public.faq.a5': 'product.alias.faqA5',
  'public.subscribe.expiryText': 'product.alias.expiryText',
  'admin.sub.view.pending': 'product.alias.subViewPending',
  'admin.sub.view.readOnly': 'product.alias.subViewReadOnly',
  'admin.sub.view.locked': 'product.alias.subViewLocked',
  'admin.sub.d04': 'product.alias.subD04',
};
