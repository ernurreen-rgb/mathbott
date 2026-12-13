"use client";
import Icon from "@/components/ui/Icon";


import React, { Component, ErrorInfo, ReactNode } from "react";
import { tr } from "@/lib/i18n/translate";
import { reportClientError } from "@/lib/error-report";

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("ErrorBoundary caught an error:", error, errorInfo);
    reportClientError(error, "react", errorInfo.componentStack || "");
  }

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }

      return (
        <div className="qmu-page min-h-screen flex items-center justify-center p-4">
          <div className="qmu-card max-w-md w-full p-7 text-center">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border-2 border-qmu-danger-line bg-qmu-danger-soft text-qmu-danger">
              <Icon name="alert" className="h-7 w-7" />
            </div>
            <h1 className="qmu-display text-2xl font-extrabold text-qmu-fg mb-2">
              {tr("error.title")}
            </h1>
            <p className="text-sm font-semibold text-qmu-muted mb-5">
              {tr("error.body")}
            </p>
            {this.state.error && (
              <details className="text-left mb-5">
                <summary className="cursor-pointer text-xs font-bold text-qmu-muted mb-2">
                  {tr("common.techDetails")}
                </summary>
                <pre className="qmu-mono text-xs bg-qmu-surface-2 border border-qmu-border text-qmu-fg-2 p-3 rounded-xl overflow-auto max-h-32">
                  {this.state.error.toString()}
                </pre>
              </details>
            )}
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, error: null });
                window.location.reload();
              }}
              className="qmu-btn-primary px-6 py-2.5 text-sm"
            >
              {tr("common.reloadPage")}
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
