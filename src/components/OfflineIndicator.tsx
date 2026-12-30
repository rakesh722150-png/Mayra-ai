import React from 'react';
import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 rounded-full bg-amber-500/90 border border-amber-300/40 px-4 py-2 text-xs font-medium text-black shadow-lg backdrop-blur-sm">
      <WifiOff size={14} />
      <span>Offline — Voice needs an internet connection</span>
    </div>
  );
};
