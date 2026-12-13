/**
 * Minimal Telegram Bot API transport: one call function and a long-poll loop.
 * Never throws and never logs: a fetch error can echo the request URL, and the
 * URL carries the bot token.
 */

const CALL_TIMEOUT_MS = 10_000;
const POLL_TIMEOUT_S = 25;
const POLL_FETCH_TIMEOUT_MS = (POLL_TIMEOUT_S + 10) * 1000;
const RETRY_DELAY_MS = 5_000;

export interface TelegramReply {
  readonly ok: boolean;
  readonly result?: unknown;
}

export interface TelegramUpdate {
  update_id: number;
  message?: { chat: { id: number }; from?: { id: number }; text?: string };
  callback_query?: {
    id: string;
    from: { id: number };
    data?: string;
    message?: { chat: { id: number }; message_id: number };
  };
}

export type TelegramCall = (method: string, body: Record<string, unknown>) => Promise<TelegramReply>;

/** Binds a bot token to a call function; resolves `{ ok: false }` when rejected, timed out or unreachable. */
export function telegramCaller(token: string, fetchFn: typeof fetch = fetch): TelegramCall {
  return (method, body) => callTelegram(token, method, body, fetchFn, AbortSignal.timeout(CALL_TIMEOUT_MS));
}

async function callTelegram(
  token: string,
  method: string,
  body: Record<string, unknown>,
  fetchFn: typeof fetch,
  signal: AbortSignal,
): Promise<TelegramReply> {
  try {
    const res = await fetchFn(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
    const parsed = (await res.json().catch(() => null)) as { result?: unknown } | null;
    return { ok: res.ok, result: parsed?.result };
  } catch {
    return { ok: false };
  }
}

export interface PollOptions {
  readonly token: string;
  readonly signal: AbortSignal;
  readonly onUpdate: (update: TelegramUpdate) => void;
  readonly onFailing?: () => void;
  readonly fetchFn?: typeof fetch;
}

/** Long-polls getUpdates until the signal aborts. Updates are handed over in order; a failing poll retries every 5s. */
export async function pollUpdates(opts: PollOptions): Promise<void> {
  let offset = 0;
  let failing = false;
  while (!opts.signal.aborted) {
    const signal = AbortSignal.any([opts.signal, AbortSignal.timeout(POLL_FETCH_TIMEOUT_MS)]);
    const body = { offset, timeout: POLL_TIMEOUT_S, allowed_updates: ["message", "callback_query"] };
    const reply = await callTelegram(opts.token, "getUpdates", body, opts.fetchFn ?? fetch, signal);
    if (opts.signal.aborted) return;
    if (!reply.ok || !Array.isArray(reply.result)) {
      // 409 means another process polls this token (or a webhook is set on it)
      if (!failing) opts.onFailing?.();
      failing = true;
      await abortableDelay(RETRY_DELAY_MS, opts.signal);
      continue;
    }
    failing = false;
    for (const update of reply.result as TelegramUpdate[]) {
      offset = update.update_id + 1;
      opts.onUpdate(update);
    }
  }
}

function abortableDelay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
  });
}
