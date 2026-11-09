/**
 * Public contact channels (supervisors' WhatsApp). Intentionally EMPTY:
 * the master prompt forbids displaying invented contact details. In production
 * these come from the admin panel (Phase 10: staff_members.whatsapp_number,
 * working_hours, is_available). Example entry shape:
 *   { id: 's1', displayName: 'Supervisor name', whatsapp: '9705XXXXXXXX', hours: '…', available: true }
 */
export interface ContactChannel {
  id: string;
  displayName: string;
  /** International format, digits only, no "+" (e.g. 9627XXXXXXXX). */
  whatsapp: string;
  hours: string;
  available: boolean;
}

export const contactChannels: ContactChannel[] = [];
