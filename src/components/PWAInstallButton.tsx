import React, { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        onClick={install}
        title="Install Mayra on your device"
        className="p-3 rounded-full bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 transition-colors shadow-lg flex items-center justify-center gap-2 cursor-pointer"
      >
        <Download size={20} className="text-rose-300" />
        <span className="text-xs font-medium tracking-wide uppercase text-rose-200 hidden sm:inline">
          Install App
        </span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          onClick={() => setShowIOSGuide(true)}
          title="Install Mayra on iPhone / iPad"
          className="p-3 rounded-full bg-gray-900/80 hover:bg-gray-800 border border-white/10 transition-colors shadow-lg flex items-center justify-center gap-2 cursor-pointer"
        >
          <Download size={20} className="text-gray-300" />
          <span className="text-xs font-medium tracking-wide uppercase text-gray-300 hidden sm:inline">
            Install
          </span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
            <div className="w-full max-w-sm rounded-2xl bg-[#111] border border-white/10 p-6 shadow-2xl text-white">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-base font-medium tracking-wide">Install Mayra on iOS</h3>
                <button
                  onClick={() => setShowIOSGuide(false)}
                  className="p-1.5 rounded-full hover:bg-white/10 transition-colors cursor-pointer"
                >
                  <X size={18} className="text-gray-400" />
                </button>
              </div>
              <ol className="space-y-2 text-sm text-gray-300 leading-relaxed">
                <li className="flex items-center gap-2">
                  <span>1. Tap the</span>
                  <Share size={15} className="text-rose-400 inline" />
                  <strong>Share</strong>
                  <span>button in Safari.</span>
                </li>
                <li>
                  2. Scroll down and tap <strong>Add to Home Screen</strong>.
                </li>
                <li>
                  3. Tap <strong>Add</strong> to launch Mayra as an app.
                </li>
              </ol>
              <button
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 w-full rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 py-2.5 text-sm font-medium text-rose-200 transition-colors cursor-pointer"
              >
                Got it
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
