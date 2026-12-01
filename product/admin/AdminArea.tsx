import { AdminApp } from '../../src/features/admin/AdminApp';
import './shell.css';
import { MfaGate } from './MfaGate';
import { LiveAdminStoreProvider } from './liveStore';
import { StaffMfaReset } from './StaffMfaReset';
import { StorageQuotaSetting, StudentStorage } from './StorageQuota';
import { PublicLibrary } from './PublicLibrary';
import { Announcements } from './Announcements';
import { StudentAvatar } from './StudentAvatar';
import { AiSettings, StudentAi } from './AiSettings';
import { StudentPhone } from './StudentPhone';
import { PaymentRequests } from './Payments';
import { SubReduce } from './SubReduce';
import { StudentFree } from './StudentFree';
import { TicketCategories, TicketExtras } from './SupportExtras';
import { StudentExceptional } from './ExceptionalAccess';
import { OpsNumbers } from './OpsNumbers';
import { DeletionRequests } from './DeletionRequests';
import { AccessPage } from './AccessPage';
import { StudentDeletionStart } from './StudentDeletionStart';
import { PlanPicker, Pricing } from './Pricing';
import { Reviews } from './Reviews';

/** Sections built in a later phase on real data (Phase 0 roadmap). */
const LATER = {} as const;

/** Phase 2 admin dashboard: two-step verification first (D-09), then the 1E dashboard on real data. */
export function AdminArea() {
  return (
    <div className="pr-scope" data-mode="product">
    <MfaGate>
      <AdminApp Provider={LiveAdminStoreProvider} live later={LATER} StaffActions={StaffMfaReset}
        StudentStorage={StudentStorage} StorageQuotaSetting={StorageQuotaSetting} PublicLibrary={PublicLibrary} Announcements={Announcements} StudentAvatar={StudentAvatar} AiSettings={AiSettings} StudentAi={StudentAi} StudentPhone={StudentPhone} PaymentRequests={PaymentRequests} SubReduce={SubReduce} StudentFree={StudentFree}
        TicketExtras={TicketExtras} TicketCategories={TicketCategories} StudentExceptional={StudentExceptional} OpsNumbers={OpsNumbers} DeletionRequests={DeletionRequests} AccessPage={AccessPage} StudentDeletionStart={StudentDeletionStart}
        Pricing={Pricing} PlanPicker={PlanPicker} Reviews={Reviews} />
    </MfaGate>
    </div>
  );
}
