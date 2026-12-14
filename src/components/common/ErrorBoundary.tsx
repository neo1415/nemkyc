import React, { Component, ErrorInfo, ReactNode } from 'react';
import { isStaleDeployError, reloadForNewRelease } from '@/utils/staleDeploy';
import { Button } from '../ui/button';
import { AlertTriangle } from 'lucide-react';

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
}

/**
 * Error Boundary Component
 * Catches JavaScript errors anywhere in the child component tree
 */
class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = {
      hasError: false,
      error: null,
      errorInfo: null,
    };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      error,
      errorInfo: null,
    };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    // An old page asking for code from before the latest release: reload once instead of failing.
    if (isStaleDeployError(error) && reloadForNewRelease()) return;
    console.error('Error Boundary caught an error:', error, errorInfo);
    
    this.setState({
      error,
      errorInfo,
    });

    // You can also log the error to an error reporting service here
    // Example: logErrorToService(error, errorInfo);
  }

  handleReset = () => {
    this.setState({
      hasError: false,
      error: null,
      errorInfo: null,
    });
  };

  render() {
    if (this.state.hasError) {
      // Custom fallback UI
      if (this.props.fallback) {
        return this.props.fallback;
      }

      // Default error UI
      return (
        <div role="alert" className="flex min-h-[60vh] items-center justify-center bg-background px-4 py-12 text-foreground">
          <div className="w-full max-w-md rounded-2xl border border-border bg-white p-6 sm:p-8">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-destructive-soft" aria-hidden>
              <AlertTriangle className="h-5 w-5 text-destructive" />
            </div>
            <h2 className="mt-4 text-xl font-semibold tracking-tight">Something went wrong</h2>
            <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">
              This part of the page stopped working. Try again, or reload the page.
            </p>
            {process.env.NODE_ENV === 'development' && this.state.error && (
              <div className="mt-4 rounded-xl border border-destructive-line bg-destructive-soft p-3">
                <p className="break-all font-mono text-sm text-destructive">
                  {this.state.error.toString()}
                </p>
                {this.state.errorInfo && (
                  <details className="mt-2">
                    <summary className="cursor-pointer text-xs text-destructive">
                      Stack trace
                    </summary>
                    <pre className="mt-2 max-h-40 overflow-auto text-xs">
                      {this.state.errorInfo.componentStack}
                    </pre>
                  </details>
                )}
              </div>
            )}
            <div className="mt-6 flex flex-col gap-2 sm:flex-row">
              <Button onClick={this.handleReset} size="lg" className="flex-1">
                Try again
              </Button>
              <Button onClick={() => window.location.reload()} variant="outline" size="lg" className="flex-1">
                Reload page
              </Button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;
