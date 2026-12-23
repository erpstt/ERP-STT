/** Login-only response consumption. Other Supabase callers retain their existing contract. */
export class LoginResponseUnavailableError extends Error {
  readonly status = 503;
  constructor() { super('No fue posible confirmar el control de acceso. Inténtelo más tarde.'); }
}
export const loginResponseUnavailable = () => new LoginResponseUnavailableError();

/** Ignored bodies must not keep a login or compensating logout waiting for EOF. */
export function discardLoginResponseBody(response: Response): void {
  try { void response.body?.cancel().catch(() => {}); } catch { /* Best effort only. */ }
}

export async function readLoginResponseText(response: Response, signal: AbortSignal, maximumBytes: number): Promise<string> {
  if (signal.aborted) { discardLoginResponseBody(response); throw loginResponseUnavailable(); }
  const reader = response.body?.getReader();
  if (!reader) return '';
  let rejectAbort!: (cause: unknown) => void;
  const aborted = new Promise<never>((_, reject) => { rejectAbort = reject; });
  const onAbort = () => rejectAbort(loginResponseUnavailable());
  signal.addEventListener('abort', onAbort, { once: true });
  // An abort immediately before installing the listener must also reject the read.
  if (signal.aborted) onAbort();
  let bytes = new Uint8Array(Math.min(maximumBytes, 4096)), size = 0, completed = false;
  const pump = async () => {
    for (;;) {
      if (signal.aborted) throw loginResponseUnavailable();
      const part = await reader.read();
      if (signal.aborted) throw loginResponseUnavailable();
      if (part.done) { completed = true; break; }
      const nextSize = size + part.value.byteLength;
      if (nextSize > maximumBytes) throw loginResponseUnavailable();
      if (nextSize > bytes.length) {
        const grown = new Uint8Array(Math.min(maximumBytes, Math.max(nextSize, bytes.length * 2)));
        grown.set(bytes.subarray(0, size)); bytes = grown;
      }
      bytes.set(part.value, size); size = nextSize;
    }
    return new TextDecoder().decode(bytes.subarray(0, size));
  };
  try {
    // One race observes the pump's eventual rejection, even after cancellation.
    return await Promise.race([pump(), aborted]);
  } finally {
    signal.removeEventListener('abort', onAbort);
    if (!completed) {
      // Neither cancel() nor a provider's underlying cancel hook may delay rejection.
      try { void reader.cancel().catch(() => {}).finally(() => { try { reader.releaseLock(); } catch {} }); } catch {}
    }
    try { reader.releaseLock(); } catch { /* A pending read may still hold the lock. */ }
  }
}

export async function readLoginResponseJson(response: Response, signal: AbortSignal, maximumBytes: number): Promise<unknown> {
  const text = await readLoginResponseText(response, signal, maximumBytes);
  if (signal.aborted) throw loginResponseUnavailable();
  return JSON.parse(text);
}
