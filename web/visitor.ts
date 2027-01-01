import { timeoutSignal } from './compat.ts';

let establishing: Promise<void> | undefined;

export class SubmissionError extends Error {}

async function failure(response: Response) {
  const data = (await response.json().catch(() => null)) as { error?: string } | null;
  return new SubmissionError(data?.error ?? '提交失败，请重试。');
}

function ensureVisitor() {
  // Share only in-flight setup. Each later action checks that the Cookie still exists.
  if (!establishing) {
    establishing = (async () => {
      const response = await fetch('/api/visitor', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
        signal: timeoutSignal(10000),
      });
      if (!response.ok) throw await failure(response);
    })().finally(() => {
      establishing = undefined;
    });
  }
  return establishing;
}

async function write<T>(url: string, init: RequestInit, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  await ensureVisitor();
  signal.throwIfAborted();
  const response = await fetch(url, { ...init, credentials: 'same-origin', cache: 'no-store', signal });
  // Preserve the caller's draft ID if the browser refuses the visitor cookie.
  if (!response.ok) throw await failure(response);
  return (await response.json()) as T;
}

export async function send<T>(
  url: string,
  method: 'POST' | 'PUT' | 'DELETE',
  body: unknown,
  signal: AbortSignal = timeoutSignal(20000),
): Promise<T> {
  return write(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }, signal);
}

export function uploadFile<T>(
  url: string,
  file: Blob,
  headers: Record<string, string>,
  signal: AbortSignal = timeoutSignal(60000),
): Promise<T> {
  return write(url, { method: 'POST', headers, body: file }, signal);
}

export function removeFile(url: string, signal: AbortSignal = timeoutSignal(20000)) {
  return write<{ removed: true }>(url, { method: 'DELETE' }, signal);
}
