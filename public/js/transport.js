export function decideTransport(mode, hasServer) {
  if (mode === 'local' || mode === 'browser') return 'browser';
  if (mode === 'server') return 'server';
  return hasServer ? 'server' : 'browser';
}

/** Frames arrive split across network chunks, so only `\n\n` ends an event. */
export async function* readSse(body) {
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of body) {
    buffer += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
    let at = buffer.indexOf('\n\n');
    while (at >= 0) {
      const frame = buffer.slice(0, at);
      buffer = buffer.slice(at + 2);
      const line = frame.split('\n').find((l) => l.startsWith('data:'));
      if (line) {
        try {
          yield JSON.parse(line.slice(5).trim());
        } catch {
          /* a comment or keep-alive frame */
        }
      }
      at = buffer.indexOf('\n\n');
    }
  }
  const tail = buffer.trim();
  if (tail.startsWith('data:')) {
    try {
      yield JSON.parse(tail.slice(5).trim());
    } catch {
      /* ignore */
    }
  }
}

export function serverTransport({ url = new URL('../../api/chat', import.meta.url), fetchImpl = fetch } = {}) {
  return {
    name: 'server',
    async *stream({ query, history, visitor, signal }) {
      const response = await fetchImpl(url, {
        method: 'POST',
        signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message: query, history, visitor }),
      });
      if (!response.ok) {
        const detail = await response.json().catch(() => ({}));
        throw new Error(detail.error ?? `HTTP ${response.status}`);
      }
      yield* readSse(response.body);
    },
  };
}

export async function probeServer({ url = new URL('../../api/health', import.meta.url), fetchImpl = fetch, timeoutMs = 1500 } = {}) {
  try {
    const response = await fetchImpl(url, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { accept: 'application/json' },
    });
    if (!response.ok) return false;
    const data = await response.json().catch(() => null);
    return Boolean(data?.ok);
  } catch {
    return false;
  }
}

/**
 * A server that dies before the first token should not leave the visitor hanging, so the
 * local brain takes over. Once part of an answer is on screen, a silent swap would look
 * like a glitch, so the error surfaces instead.
 */
export async function* streamWithFallback(primary, secondary, args) {
  let started = false;
  try {
    for await (const event of primary.stream(args)) {
      started = true;
      yield event;
    }
  } catch (error) {
    if (started || args.signal?.aborted) throw error;
    yield { type: 'meta', fallback: primary.name, reason: error.message };
    yield* secondary.stream(args);
  }
}

export function createTransports({ mode = 'auto', local, fetchImpl = fetch, probe = probeServer } = {}) {
  if (!local) throw new Error('createTransports butuh transport lokal.');
  let resolved;

  const resolve = async () => {
    if (!resolved) {
      const hasServer = mode === 'server' ? true : mode === 'local' ? false : await probe({ fetchImpl });
      resolved = decideTransport(mode, hasServer) === 'server'
        ? serverTransport({ fetchImpl })
        : local;
    }
    return resolved;
  };

  return {
    mode,
    async resolve() {
      return resolve();
    },
    async *stream(args) {
      const primary = await resolve();
      if (primary.name !== 'server') {
        yield* primary.stream(args);
        return;
      }
      yield* streamWithFallback(primary, local, args);
    },
    reset() {
      resolved = undefined;
    },
  };
}
