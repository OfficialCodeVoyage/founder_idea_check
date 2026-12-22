export class TimeLimitError extends Error {
  constructor(limitMs: number) {
    super(`gave no answer within ${limitMs} ms`);
    this.name = "TimeLimitError";
  }
}

/**
 * Runs `run`, tells it to stop at `limitMs`, and rejects `graceMs` later whether
 * or not it listened. The second half is what keeps the caller's promise: a
 * connection that ignores its signal cannot hold up the rest.
 */
export async function withTimeLimit<T>({
  limitMs,
  graceMs,
  run,
}: {
  limitMs: number;
  graceMs: number;
  run: (abortSignal: AbortSignal) => Promise<T>;
}): Promise<T> {
  const controller = new AbortController();
  const stop = setTimeout(() => controller.abort(), limitMs);
  let giveUp: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    giveUp = setTimeout(
      () => reject(new TimeLimitError(limitMs)),
      limitMs + graceMs
    );
  });
  try {
    return await Promise.race([run(controller.signal), expired]);
  } finally {
    clearTimeout(stop);
    clearTimeout(giveUp);
  }
}
