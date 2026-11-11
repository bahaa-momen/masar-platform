import { createRoot } from 'react-dom/client';
import '../styles/tokens.css';
import '../styles/base.css';
import '../styles/components.css';
import './preview.css';
import '../features/public/public.css';
import '../features/auth/auth.css';
import { AppProvider } from '../i18n/I18nProvider';
import { bundledStore } from '../i18n/bundled';
import { ToastProvider } from '../components/ui';
import { PreviewApp } from './PreviewApp';
import { AuthProvider, createMockAuth } from '../services/auth';

// Preview only: in-memory simulated auth (D-17). Phase 2 passes the Supabase implementation instead, without a simulation.
const { service, simulation } = createMockAuth();

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <AppProvider store={bundledStore}>
      <AuthProvider service={service} simulation={simulation}>
        <ToastProvider>
          <PreviewApp />
        </ToastProvider>
      </AuthProvider>
    </AppProvider>,
  );
}
