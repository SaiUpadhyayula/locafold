export function registerOffline(
  onStatus: (status: string) => void,
): () => void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) {
    onStatus('Offline install available in the production build');
    return () => {};
  }
  let disposed = false;
  const listener = (event: MessageEvent) => {
    if (!disposed && event.data?.type === 'OFFLINE_STATUS')
      onStatus(
        event.data.ready
          ? 'Ready offline'
          : 'Offline assets incomplete. Reconnect and reload.',
      );
  };
  navigator.serviceWorker.addEventListener('message', listener);
  navigator.serviceWorker
    .register('/sw.js')
    .then(async (registration) => {
      await navigator.serviceWorker.ready;
      if (disposed) return;
      registration.active?.postMessage('CHECK_OFFLINE');
      if (registration.waiting)
        onStatus('Update ready. Close all tabs and reopen to install.');
      registration.addEventListener('updatefound', () => {
        const worker = registration.installing;
        worker?.addEventListener('statechange', () => {
          if (
            !disposed &&
            worker.state === 'installed' &&
            navigator.serviceWorker.controller
          )
            onStatus('Update ready. Close all tabs and reopen to install.');
        });
      });
    })
    .catch(() => {
      if (!disposed)
        onStatus('Offline installation unavailable. Reconnect and reload.');
    });
  return () => {
    disposed = true;
    navigator.serviceWorker.removeEventListener('message', listener);
  };
}
