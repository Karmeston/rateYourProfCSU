// Compatibility helpers for older mobile browsers and in-app WebViews (e.g. WeChat, Safari 15/16).

export function randomUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function timeoutSignal(ms: number): AbortSignal {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(ms);
  }
  const controller = new AbortController();
  const timer = globalThis.setTimeout(
    () => controller.abort(new DOMException('Timeout', 'TimeoutError')),
    ms,
  );
  controller.signal.addEventListener('abort', () => globalThis.clearTimeout(timer), { once: true });
  return controller.signal;
}

export function openDialog(dialog: HTMLDialogElement | null) {
  if (!dialog) return;
  if (typeof dialog.showModal === 'function') {
    if (!dialog.open) dialog.showModal();
  } else {
    dialog.setAttribute('open', '');
  }
}

export function closeDialog(dialog: HTMLDialogElement | null, fallbackClose: () => void) {
  if (!dialog) return fallbackClose();
  if (typeof dialog.close === 'function' && typeof dialog.showModal === 'function') {
    dialog.close();
  } else {
    dialog.removeAttribute('open');
    fallbackClose();
  }
}
