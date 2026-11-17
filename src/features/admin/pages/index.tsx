import type { ReactNode } from 'react';
import type { AdminSectionId } from '../nav';
import { OverviewPage } from './Overview';
import { StudentDetail, StudentsPage } from './Students';
import { SubscriptionsPage } from './Subscriptions';
import { SupportPage, TicketDetail } from './Support';
import { FeedbackPage } from './Feedback';
import { StaffDetail, StaffPage } from './Staff';
import { ContactPage } from './Contact';
import { AuditPage } from './Audit';
import { SettingsPage } from './Settings';
import { AdminNotFound } from './Misc';
import { useAdminMode } from '../mode';

/** Phase 6C: the public library page comes from the running mode (product only). */
function LibrarySection() {
  const { PublicLibrary } = useAdminMode();
  return PublicLibrary ? <PublicLibrary /> : <AdminNotFound />;
}

/** Phase 8A: the announcements page comes from the running mode (product only). */
function AnnouncementsSection() {
  const { Announcements } = useAdminMode();
  return Announcements ? <Announcements /> : <AdminNotFound />;
}

/** Pricing A: the plans page comes from the running mode (product only). */
function PricingSection() {
  const { Pricing } = useAdminMode();
  return Pricing ? <Pricing /> : <AdminNotFound />;
}

/** Section → page. `id` is the optional second path segment (#admin/students/:id). */
export const ADMIN_PAGES: Record<AdminSectionId, (id: string | null) => ReactNode> = {
  overview: (id) => (id ? <AdminNotFound /> : <OverviewPage />),
  students: (id) => (id ? <StudentDetail key={id} id={id} /> : <StudentsPage />),
  subscriptions: (id) => (id ? <AdminNotFound /> : <SubscriptionsPage />),
  support: (id) => (id ? <TicketDetail key={id} id={id} /> : <SupportPage />),
  feedback: (id) => (id ? <AdminNotFound /> : <FeedbackPage />),
  staff: (id) => (id ? <StaffDetail key={id} id={id} /> : <StaffPage />),
  contact: (id) => (id ? <AdminNotFound /> : <ContactPage />),
  audit: (id) => (id ? <AdminNotFound /> : <AuditPage />),
  settings: (id) => (id ? <AdminNotFound /> : <SettingsPage />),
  library: (id) => (id ? <AdminNotFound /> : <LibrarySection />),
  announcements: (id) => (id ? <AdminNotFound /> : <AnnouncementsSection />),
  pricing: (id) => (id ? <AdminNotFound /> : <PricingSection />),
  access: () => <AdminNotFound />,
};
