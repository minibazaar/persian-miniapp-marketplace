/* Trusted Discovery Rate funnel for static AI-tool pages.
   Privacy: random per-tab session id (sessionStorage), server stores
   only its HMAC; no IP/query/user data. See src/lib/discovery.ts. */
(function () {
  try {
    var path = location.pathname;
    var m = path.match(/^\/(?:ar\/)?ai-tools\/(?:fa\/)?([a-z0-9][a-z0-9-]*)\/?$/);
    if (!m || m[1] === 'guides' || m[1] === 'fa') return;
    var slug = m[1];
    var locale = path.indexOf('/ar/') === 0 ? 'ar' : path.indexOf('/ai-tools/fa/') === 0 ? 'fa' : 'en';
    var id = sessionStorage.getItem('mb-discovery-session');
    if (!id) {
      id = (window.crypto && crypto.randomUUID)
        ? crypto.randomUUID().replace(/-/g, '')
        : Date.now().toString(36) + Math.random().toString(36).slice(2, 14);
      sessionStorage.setItem('mb-discovery-session', id);
    }
    function send(eventType) {
      var body = JSON.stringify({
        eventType: eventType,
        productKind: 'ai-tool',
        productSlug: slug,
        sessionId: id,
        locale: locale,
      });
      if (navigator.sendBeacon &&
          navigator.sendBeacon('/api/discovery/events', new Blob([body], { type: 'application/json' }))) return;
      fetch('/api/discovery/events', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: body,
        keepalive: true,
      }).catch(function () {});
    }
    send('product_view');
    var badge = document.querySelector('.trust-status-badge');
    if (badge && 'IntersectionObserver' in window) {
      var observer = new IntersectionObserver(function (entries) {
        if (entries.some(function (e) { return e.isIntersecting; })) {
          send('evidence_view');
          observer.disconnect();
        }
      }, { threshold: 0.25 });
      observer.observe(badge);
    }
    document.querySelectorAll('a.btn[target="_blank"]').forEach(function (a) {
      a.addEventListener('click', function () { send('open_click'); });
    });
  } catch (e) { /* tracking must never break the page */ }
})();
