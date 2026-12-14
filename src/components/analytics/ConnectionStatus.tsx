import React, { useEffect, useState } from 'react';
import { Wifi, WifiOff } from 'lucide-react';
import { cn } from '@/lib/utils';
import { connectionMonitor } from '@/utils/errorHandling';

interface ConnectionStatusProps {
  className?: string;
  showLabel?: boolean;
}

/**
 * Connection Status Indicator Component
 * Displays real-time connection status with visual indicator
 */
const ConnectionStatus: React.FC<ConnectionStatusProps> = ({
  className,
  showLabel = true,
}) => {
  const [connected, setConnected] = useState(connectionMonitor.getStatus());

  useEffect(() => {
    // Subscribe to connection status changes
    const unsubscribe = connectionMonitor.subscribe(setConnected);

    // Start periodic connectivity checks
    connectionMonitor.startPeriodicCheck(30000); // Check every 30 seconds

    return () => {
      unsubscribe();
    };
  }, []);

  // A quiet pill: green dot when connected, red when not. The words carry the meaning, not only the colour.
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={showLabel ? undefined : connected ? 'Connected' : 'Disconnected'}
      className={cn(
        'inline-flex h-9 items-center gap-2 rounded-full px-3 text-sm font-medium',
        connected ? 'bg-success-soft text-success' : 'bg-destructive-soft text-destructive',
        className,
      )}
    >
      {connected ? <Wifi className="h-4 w-4" aria-hidden /> : <WifiOff className="h-4 w-4" aria-hidden />}
      {showLabel && <span>{connected ? 'Connected' : 'Disconnected'}</span>}
    </div>
  );
};

export default ConnectionStatus;
