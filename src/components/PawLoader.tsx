import React from 'react';
import { PawPrint } from 'lucide-react';

interface PawLoaderProps {
  label?: string;
  compact?: boolean;
}

/**
 * Animated stepping pet paw loader shown during async AI, location, and sync actions.
 */
export function PawLoader({ label = 'Working on it...', compact = false }: PawLoaderProps) {
  return (
    <div className={`paw-loader ${compact ? 'compact' : ''}`} role="status" aria-live="polite">
      <div className="paw-track" aria-hidden="true">
        <span className="paw-step paw-1">
          <PawPrint size={compact ? 16 : 22} />
        </span>
        <span className="paw-step paw-2">
          <PawPrint size={compact ? 16 : 22} />
        </span>
        <span className="paw-step paw-3">
          <PawPrint size={compact ? 16 : 22} />
        </span>
      </div>
      {label && <span className="paw-label">{label}</span>}
    </div>
  );
}
