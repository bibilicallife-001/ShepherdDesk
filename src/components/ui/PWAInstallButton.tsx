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
        <div className="text-xs font-semibold text-[#218653]">
          Installed on this device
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
        className="inline-flex items-center gap-2 rounded-lg bg-[#075B78] px-3.5 py-2 min-h-[40px] text-xs font-semibold text-white hover:bg-[#043B50] transition-colors whitespace-nowrap shrink-0"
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
          className="inline-flex items-center gap-2 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#181C23] px-3.5 py-2 min-h-[40px] text-xs font-semibold text-[#111318] dark:text-[#FFFFFF] hover:bg-[#EAF3F6] dark:hover:bg-white/10 transition-colors whitespace-nowrap shrink-0"
        >
          <Smartphone className="w-4 h-4 text-[#075B78] dark:text-[#4BA7C5]" />
          {isIOS ? 'Install on iOS' : 'Install Instructions'}
        </button>

        <Modal
          open={showGuide}
          onClose={() => setShowGuide(false)}
          title="Install ShepherdDesk App"
          subtitle="Add ShepherdDesk to your home screen or desktop for quick access"
          size="sm"
          footer={
            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="px-4 py-2 min-h-[40px] rounded-lg bg-[#075B78] hover:bg-[#043B50] text-white text-sm font-semibold"
            >
              Done
            </button>
          }
        >
          <div className="space-y-3 text-sm text-[#68727D] dark:text-[#9BA3AE]">
            {isIOS ? (
              <ol className="list-decimal list-inside space-y-2">
                <li>Tap the <strong className="text-[#111318] dark:text-white">Share</strong> icon in your Safari toolbar.</li>
                <li>Scroll down and tap <strong className="text-[#111318] dark:text-white">Add to Home Screen</strong>.</li>
                <li>Tap <strong className="text-[#111318] dark:text-white">Add</strong> to open ShepherdDesk directly from your home screen.</li>
              </ol>
            ) : (
              <p>
                Open your browser’s address bar or menu and select <strong className="text-[#111318] dark:text-white">Install ShepherdDesk</strong> (or <strong className="text-[#111318] dark:text-white">Add to Home Screen</strong> on mobile).
              </p>
            )}
          </div>
        </Modal>
      </>
    );
  }

  return null;
};
