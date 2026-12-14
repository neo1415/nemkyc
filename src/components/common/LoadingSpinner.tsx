import React from 'react';
import { Loader2 } from 'lucide-react';

interface LoadingSpinnerProps {
  size?: 'sm' | 'md' | 'lg';
  text?: string;
  className?: string;
}

/** Spinner with words. Announced to screen readers; still for people who turn motion off. */
const LoadingSpinner: React.FC<LoadingSpinnerProps> = ({ size = 'md', text = 'Loading…', className = '' }) => {
  const sizeClasses = { sm: 'h-4 w-4', md: 'h-6 w-6', lg: 'h-8 w-8' };

  return (
    <div role="status" aria-live="polite" className={`flex flex-col items-center justify-center gap-3 ${className}`}>
      <Loader2 className={`${sizeClasses[size]} animate-spin text-primary motion-reduce:animate-none`} aria-hidden />
      {text ? <p className="text-sm font-medium text-muted-foreground">{text}</p> : <span className="sr-only">Loading</span>}
    </div>
  );
};

export default LoadingSpinner;
