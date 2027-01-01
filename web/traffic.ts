import type { Route } from './routing';
import { randomUuid } from './compat.ts';

export function recordPageView(route: Route) {
  try {
    if (navigator.doNotTrack === '1') return;
    // Historical traffic rows and the database constraint use guide for the feedback page.
    const page =
      route.page === 'catalog'
        ? 'catalog'
        : route.page === 'feedback'
          ? 'guide'
          : route.page === 'detail'
            ? 'course'
            : null;
    if (!page) return;
    const body = JSON.stringify({
      id: randomUuid(),
      page,
      targetId: route.page === 'detail' ? Number(route.id) : 0,
    });
    const payload = new Blob([body], { type: 'application/json' });
    let sent = false;
    try {
      sent = navigator.sendBeacon?.('/api/traffic', payload) ?? false;
    } catch {
      // A blocked beacon must not interrupt navigation.
    }
    if (!sent) {
      void fetch('/api/traffic', {
        method: 'POST',
        body: payload,
        credentials: 'omit',
        keepalive: true,
      }).catch(() => {});
    }
  } catch {
    // Analytics must never interrupt page navigation on older mobile browsers.
  }
}
