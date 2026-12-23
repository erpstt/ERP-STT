type BoundedBinaryResponseOptions = {
  maxBytes: number;
  signal: AbortSignal;
  limitMessage: string;
  readErrorMessage: string;
};

export function cancelBinaryResponse(response: Response) {
  try { void response.body?.cancel().catch(() => undefined); }
  catch { /* Cancellation must not replace the safe caller error. */ }
}

export async function readBoundedBinaryResponse(response: Response, options: BoundedBinaryResponseOptions): Promise<Buffer> {
  const { maxBytes, signal, limitMessage, readErrorMessage } = options;
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
    cancelBinaryResponse(response);
    throw Error(readErrorMessage);
  }
  const declaredLength = Number(response.headers.get('content-length') ?? 0);
  if (declaredLength > maxBytes) {
    cancelBinaryResponse(response);
    throw Error(limitMessage);
  }
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try { reader = response.body?.getReader(); }
  catch {
    cancelBinaryResponse(response);
    throw Error(readErrorMessage);
  }
  if (!reader) return Buffer.alloc(0);
  let bytes = Buffer.alloc(0);
  let length = 0;
  let limitExceeded = false;
  let rejectRead: ((reason: Error) => void) | undefined;
  const abortRead = () => rejectRead?.(Error(readErrorMessage));
  signal.addEventListener('abort', abortRead, { once: true });
  try {
    while (true) {
      const result = await new Promise<ReadableStreamReadResult<Uint8Array>>((resolve, reject) => {
        rejectRead = reject;
        if (signal.aborted) { abortRead(); return; }
        reader.read().then(resolve, reject);
      }).finally(() => { rejectRead = undefined; });
      if (result.done) return bytes.subarray(0, length);
      if (!(result.value instanceof Uint8Array)) throw Error('Invalid download chunk');
      if (result.value.byteLength > maxBytes - length) {
        limitExceeded = true;
        throw Error('Download limit exceeded');
      }
      const required = length + result.value.byteLength;
      if (required > bytes.length) {
        const capacity = Math.min(maxBytes, Math.max(required, bytes.length * 2, 64 * 1024));
        const grown = Buffer.alloc(capacity);
        bytes.copy(grown, 0, 0, length);
        bytes = grown;
      }
      bytes.set(result.value, length);
      length = required;
    }
  } catch {
    try { void reader.cancel().catch(() => undefined); }
    catch { /* A failed or pending cancellation must not delay rejection. */ }
    throw Error(limitExceeded ? limitMessage : readErrorMessage);
  } finally {
    signal.removeEventListener('abort', abortRead);
    try { reader.releaseLock(); }
    catch { /* A pending provider read must not keep the caller waiting. */ }
  }
}
