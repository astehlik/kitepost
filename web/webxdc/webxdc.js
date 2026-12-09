// window.webxdc of the apps Postmännche ships; ui/main/chat/Webxdc.tsx answers in the parent window.
(() => {
  const params = new URLSearchParams(location.search);
  const unsupported = () => Promise.reject(new Error('not supported in Postmännche'));
  let listener;
  let ready;
  addEventListener('message', ev => {
    if (ev.source !== parent || !listener) return;
    for (const update of ev.data.updates) listener(update);
    if (ev.data.initial) ready?.();
  });
  // Links would replace the app; Postmännche's frame-src keeps the frame on Postmännche's origin anyway.
  document.addEventListener(
    'click',
    ev => {
      const link = ev.target instanceof Element ? ev.target.closest('a[href]') : null;
      if (link && !link.getAttribute('href').startsWith('#')) ev.preventDefault();
    },
    true,
  );
  window.webxdc = {
    selfAddr: params.get('addr') ?? '',
    selfName: params.get('name') ?? '',
    sendUpdateInterval: 1000,
    sendUpdateMaxSize: 100 * 1024,
    setUpdateListener(callback, serial = 0) {
      listener = callback;
      parent.postMessage({ type: 'listen', serial }, '*');
      return new Promise(resolve => (ready = resolve));
    },
    getAllUpdates: () => Promise.resolve([]),
    sendUpdate(update) {
      parent.postMessage({ type: 'update', update: JSON.parse(JSON.stringify(update)) }, '*');
    },
    sendToChat: unsupported,
    importFiles: unsupported,
    joinRealtimeChannel() {
      throw new Error('not supported in Postmännche');
    },
  };
})();
