import React, { useState } from 'react';
import { Download, Smartphone } from 'lucide-react';
import { usePWAInstall } from '../../hooks/usePWAInstall';
import { Modal } from './Modal';

export const PWAInstallButton: React.FC<{ variant?: 'compact' | 'panel' }> = ({
  variant = 'compact',
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    if (variant === 'panel') {
      return (
        <div className="text-xs font-semibold text-[#16A36A]">
          Installed on this device (Standalone mode active)
        </div>
      );
    }
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className="inline-flex items-center gap-2 rounded-lg bg-[#245BDB] px-3.5 py-2 min-h-[40px] text-xs font-semibold text-white hover:bg-[#1D4BB8] transition-colors whitespace-nowrap shrink-0"
      >
        <Download className="w-4 h-4" />
        Install App
      </button>
    );
  }

  if (isIOS || variant === 'panel') {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowGuide(true)}
          className="inline-flex items-center gap-2 rounded-lg border border-[#DCE6F5] dark:border-[#27354D] bg-white dark:bg-[#182235] px-3.5 py-2 min-h-[40px] text-xs font-semibold text-[#26364A] dark:text-[#F1F5F9] hover:bg-[#EAF2FF] dark:hover:bg-white/10 transition-colors whitespace-nowrap shrink-0"
        >
          <Smartphone className="w-4 h-4 text-[#245BDB] dark:text-[#60A5FA]" />
          {isIOS ? 'Install on iOS' : 'Install Instructions'}
        </button>

        <Modal
          open={showGuide}
          onClose={() => setShowGuide(false)}
          title="Install ShepherdDesk App"
          subtitle="Add ShepherdDesk to your home screen or desktop for standalone access"
          size="sm"
          footer={
            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="px-4 py-2 min-h-[40px] rounded-lg bg-[#245BDB] hover:bg-[#1D4BB8] text-white text-sm font-semibold"
            >
              Done
            </button>
          }
        >
          <div className="space-y-3 text-sm text-[#64748B] dark:text-[#94A3B8]">
            {isIOS ? (
              <ol className="list-decimal list-inside space-y-2">
                <li>Tap the <strong className="text-[#26364A] dark:text-white">Share</strong> icon in your Safari toolbar.</li>
                <li>Scroll down and tap <strong className="text-[#26364A] dark:text-white">Add to Home Screen</strong>.</li>
                <li>Tap <strong className="text-[#26364A] dark:text-white">Add</strong> to launch ShepherdDesk in standalone mode.</li>
              </ol>
            ) : (
              <p>
                Open your browser’s address bar or menu and select <strong className="text-[#26364A] dark:text-white">Install ShepherdDesk</strong> (or <strong className="text-[#26364A] dark:text-white">Add to Home Screen</strong> on mobile). Your browser triggers native installation automatically when supported.
              </p>
            )}
          </div>
        </Modal>
      </>
    );
  }

  return null;
};
