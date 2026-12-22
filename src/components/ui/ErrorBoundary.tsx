import React from 'react';
import { AlertTriangle, Home, RefreshCw } from 'lucide-react';

export interface ErrorBoundaryProps {
  children: React.ReactNode;
  scope?: 'app' | 'route';
  resetKey?: string;
  onReturnHome?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  public static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    const raw = (error instanceof Error ? error.message : '').trim();
    const safeMessage =
      raw && raw.length <= 180 && !/firebase|firestore|token|stack|secret|iam/i.test(raw)
        ? raw
        : 'An unexpected interface error occurred while displaying this view.';
    return {
      hasError: true,
      errorMessage: safeMessage,
    };
  }

  public componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error(
      `[ErrorBoundary] ${JSON.stringify({
        scope: this.props.scope || 'route',
        name: error?.name || 'Error',
        hasComponentStack: Boolean(info?.componentStack),
      })}`
    );
  }

  public componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, errorMessage: '' });
    }
  }

  private handleRetry = (): void => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  private handleReload = (): void => {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  private handleReturnHome = (): void => {
    this.setState({ hasError: false, errorMessage: '' });
    this.props.onReturnHome?.();
  };

  public render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const isAppScope = this.props.scope === 'app';

    return (
      <div
        role="alert"
        className={
          isAppScope
            ? 'min-h-screen bg-[#F5F6F7] dark:bg-[#111318] text-[#111318] dark:text-[#FFFFFF] flex items-center justify-center p-6'
            : 'min-h-[300px] flex items-center justify-center p-6'
        }
      >
        <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-6 sm:p-8 shadow-sm space-y-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-[#D99521] shrink-0 mt-0.5" />
            <div className="space-y-1 min-w-0">
              <h2 className="font-heading text-base font-bold text-[#111318] dark:text-[#FFFFFF]">
                {isAppScope ? 'ShepherdDesk encountered an error' : 'Unable to display this section'}
              </h2>
              <p className="text-xs leading-relaxed text-[#68727D] dark:text-[#CBD5E1]">
                {this.state.errorMessage}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2.5 pt-2">
            <button
              type="button"
              onClick={isAppScope ? this.handleReload : this.handleRetry}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#075B78] hover:bg-[#043B50] px-4 py-2 min-h-[40px] text-xs font-semibold text-white transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {isAppScope ? 'Reload ShepherdDesk' : 'Try Again'}
            </button>
            {!isAppScope && this.props.onReturnHome && (
              <button
                type="button"
                onClick={this.handleReturnHome}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] px-4 py-2 min-h-[40px] text-xs font-semibold text-[#111318] dark:text-[#FFFFFF] hover:bg-[#EAF3F6] dark:hover:bg-white/5 transition-colors"
              >
                <Home className="w-3.5 h-3.5" />
                Return to Dashboard
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }
}
