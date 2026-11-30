import { createContext, useContext } from 'react';
import type { ComponentType } from 'react';
import type { AdminSectionId } from './nav';
import type { Staff } from './model';

/**
 * Phase 2: how the dashboard runs. Preview (default): the labelled 1E simulation.
 * Product: `live` hides the preview-only controls, `later` locks sections built in a later
 * phase, and `StaffActions` adds server-side actions to a staff member's page (P2-7 MFA reset);
 * `StudentStorage` / `StorageQuotaSetting` (6B, Q-41) add the storage limit controls; `PublicLibrary` (6C) is the
 * public library section; `Announcements` (8A, Q-59) the announcements section; `StudentAvatar` (8C) the
 * student's picture; `AiSettings` / `StudentAi` (9B) the AI assistant's settings and a student's use. The preview passes none.
 */
export interface AdminMode {
  live: boolean;
  later: Partial<Record<AdminSectionId, string>>;
  StaffActions?: ComponentType<{ staff: Staff }>;
  /** Phase 6B (Q-41), product only: a student's storage (numbers) and the owner's own-limit control. */
  StudentStorage?: ComponentType<{ studentId: string }>;
  /** Phase 6B (Q-41), product only: the general storage limit in the settings. */
  StorageQuotaSetting?: ComponentType;
  /** Phase 6C (Q-42), product only: the public library section; without it the section does not exist. */
  PublicLibrary?: ComponentType;
  /** Phase 8A (Q-59), product only: the announcements section; without it the section does not exist. */
  Announcements?: ComponentType;
  /** Phase 8C (Q-63, amended), product only: the student's profile picture for staff holding users.view. */
  StudentAvatar?: ComponentType<{ studentId: string }>;
  /** Phase 9B (D-07 a, Q-72 a), product only: the AI assistant settings and totals (numbers only). */
  AiSettings?: ComponentType;
  /** Phase 9B (Q-72 a), product only: a student's AI use this month (a percentage) and her own limit. */
  StudentAi?: ComponentType<{ studentId: string }>;
  /** Phase 13J, product only: the student's WhatsApp number on her card — a chat link, and set/clear for users.create. */
  StudentPhone?: ComponentType<{ studentId: string; phone: string | null }>;
  /** Phase 13K, product only: the payment receipts students sent (top of Subscriptions). */
  PaymentRequests?: ComponentType;
  /** Phase 13L, product only: "take days off" — take days off a running subscription (subscriptions.manage, with a reason). */
  SubReduce?: ComponentType<{ subId: string; expiresAt: string | null }>;
  /** Phase 13M-1, product only: the free plan for one student (follow / allow / withdraw). */
  StudentFree?: ComponentType<{ studentId: string }>;
  /** Phase 10C (Q-81 a, Q-82), product only: a ticket's category and the student's attachments. */
  TicketExtras?: ComponentType<{ ticketId: string }>;
  /** Phase 10C (Q-82), product only: the owner's ticket categories (rename, hide, add). */
  TicketCategories?: ComponentType;
  /** Phase 10D (D-05), product only: the owner's exceptional, read-only access to a student's academic content. */
  StudentExceptional?: ComponentType<{ studentId: string }>;
  /** Phase 10D (Q-85 b), product only: the operations numbers on the overview (aggregates only). */
  OpsNumbers?: ComponentType;
  /** Phase 11G (D-05), product only: the owner's "Exceptional access" section. Without it the section keeps its "waiting for D-05" notice (preview). */
  AccessPage?: ComponentType;
  /** Phase 11D (D-08), product only: the account deletion requests, for staff holding users.delete. */
  DeletionRequests?: ComponentType;
  /** Phase 11H (decision D), product only: start a deletion request for the student (replaces the old disabled button). */
  StudentDeletionStart?: ComponentType<{ studentId: string }>;
  /** Pricing A (Q-109…Q-120), product only: the owner's plans and prices. Without it the section does not exist. */
  Pricing?: ComponentType;
  /** Pricing A, product only: choose the plan when activating or renewing (the price is set by the database). */
  PlanPicker?: ComponentType<{ subId: string; value: string | null; onChange: (plan: { id: string; days: number; coupon?: string } | null) => void }>;
  /** Phase 13B (Q-84 amended), product only: the students' public reviews on the Feedback page (hide / show). */
  Reviews?: ComponentType;
}
/** A product-only section exists only where the running mode provides its page. */
export const hasProductPage = (m: Pick<AdminMode, 'PublicLibrary' | 'Announcements' | 'Pricing'>, id: AdminSectionId): boolean =>
  id === 'library' ? Boolean(m.PublicLibrary) : id === 'announcements' ? Boolean(m.Announcements) : id === 'pricing' ? Boolean(m.Pricing) : false;
/** D-05 was approved (2026-11-15): where the product provides its page, the section no longer waits for the decision. */
export const isPending = (m: Pick<AdminMode, 'AccessPage'>, s: { id: AdminSectionId; pending?: string }): boolean =>
  Boolean(s.pending) && !(s.id === 'access' && m.AccessPage);
/** The owner's own section (D-05: never granted to anyone else). */
export const ownerSection = (m: Pick<AdminMode, 'AccessPage'>, s: { id: AdminSectionId }): boolean => s.id === 'access' && Boolean(m.AccessPage);
export const AdminModeContext = createContext<AdminMode>({ live: false, later: {} });
export const useAdminMode = (): AdminMode => useContext(AdminModeContext);
