import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  registerSW({
    immediate: true,
    onOfflineReady() {
      // Offline app shell cached and ready for offline navigation
      window.dispatchEvent(new CustomEvent('shepherddesk:pwa-offline-ready'));
    },
    onNeedRefresh() {
      // Notify active UI that a newer ShepherdDesk release has been installed
      window.dispatchEvent(new CustomEvent('shepherddesk:pwa-update-available'));
    },
    onRegisterError(error) {
      console.warn(
        `[PWA] Service worker registration skipped: ${JSON.stringify({
          name: error instanceof Error ? error.name : 'RegistrationError',
        })}`
      );
    },
  });
}

createRoot(document.getElementById('root')!).render(<App />);
