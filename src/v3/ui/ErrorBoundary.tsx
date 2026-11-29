/** If a screen fails, say so calmly and offer a reload. Originals are never touched, so nothing is lost. */
import { Component, type ReactNode } from 'react';
import { T } from './text';

export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error('InFlight V3: a screen failed', error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="inflight-v2 v3-root" data-v2-theme="dark">
        <section className="v3-empty-screen" role="alert">
          <h1>{T.errorHeading}</h1>
          <p>{T.errorBody}</p>
          <button type="button" className="v3-primary" onClick={() => window.location.reload()}>{T.reload}</button>
        </section>
      </div>
    );
  }
}
