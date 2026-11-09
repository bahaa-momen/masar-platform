/**
 * D-04 (final, 2026-11-07). After a subscription expires the student has a fixed
 * read-only window of exactly 72 hours, counted from the moment of expiry
 * (time-zone independent; shown in the student's local time). It is NOT an
 * owner setting (D-04c). After the window: no academic content and no export
 * until renewal; renewal restores full access immediately. Nothing is deleted.
 *
 * Display-only in Phase 1. Real enforcement is server-side (RLS / server
 * functions) in Phase 10, or Phase 2 if D-12 is approved.
 */
export const READ_ONLY_WINDOW_HOURS = 72;
export const READ_ONLY_WINDOW_MS = READ_ONLY_WINDOW_HOURS * 60 * 60 * 1000;

/** The "ends soon" banner appears this many days before expiry. Reminder schedules (7/3/1) are configured in Phase 10. */
export const EXPIRING_SOON_DAYS = 7;
