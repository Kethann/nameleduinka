import { Component, type ReactNode } from 'react';

/**
 * Last-resort screen instead of a blank page: for example when an old open tab
 * asks for creator code that a newer deploy has replaced.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error('The page stopped working', error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="panel center">
        <h2>Something went wrong</h2>
        <p className="muted">The page may have been updated. Reloading usually fixes it.</p>
        <button className="primary" onClick={() => location.reload()}>
          Reload
        </button>
      </div>
    );
  }
}
