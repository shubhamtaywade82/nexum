/**
 * `nexum telegram` — drive a running `nexum serve` from Telegram.
 *
 *   NEXUM_TELEGRAM_BOT_TOKEN   dedicated bot (Telegram allows one poller per token)
 *   NEXUM_TELEGRAM_CHAT_ID     the only chat it answers in
 *   NEXUM_TELEGRAM_OWNER_IDS   comma-separated user ids allowed to command it
 *
 *   nexum telegram [--url http://127.0.0.1:3777]
 */

import { NexumClient } from "../assistant/client/index.js";
import { readEnv } from "../platform/environment.js";
import { pollUpdates, telegramCaller } from "../telegram/bot-api.js";
import { createTelegramBridge } from "../telegram/bridge.js";

export interface TelegramCliConfig {
  readonly token: string;
  readonly chatId: string;
  readonly owners: ReadonlySet<string>;
}

/** Reads the three required settings; lists what is missing instead of starting a bot nobody may command. */
export function telegramConfigFromEnv(
  get: (key: string) => string | undefined = readEnv,
): { ok: true; config: TelegramCliConfig } | { ok: false; missing: string[] } {
  const token = get("TELEGRAM_BOT_TOKEN")?.trim();
  const chatId = get("TELEGRAM_CHAT_ID")?.trim();
  const owners = new Set(
    (get("TELEGRAM_OWNER_IDS") ?? "")
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean),
  );
  const missing = [
    ...(token ? [] : ["NEXUM_TELEGRAM_BOT_TOKEN"]),
    ...(chatId ? [] : ["NEXUM_TELEGRAM_CHAT_ID"]),
    ...(owners.size > 0 ? [] : ["NEXUM_TELEGRAM_OWNER_IDS"]),
  ];
  if (!token || !chatId || missing.length > 0) return { ok: false, missing };
  return { ok: true, config: { token, chatId, owners } };
}

function parseUrlArg(args: string[]): string | undefined {
  const index = args.findIndex((a) => a === "--url" || a === "-u");
  return index >= 0 ? args[index + 1] : undefined;
}

const log = (line: string): void => void process.stderr.write(`[nexum telegram] ${line}\n`);

export async function main(args: string[]): Promise<void> {
  const parsed = telegramConfigFromEnv();
  if (!parsed.ok) {
    log(`missing ${parsed.missing.join(", ")}; see docs/guide/telegram.md`);
    process.exitCode = 1;
    return;
  }
  const client = new NexumClient({ baseUrl: parseUrlArg(args) });
  const reachable = await client.health().then(
    () => true,
    () => false,
  );
  if (!reachable) {
    log(`no host at ${client.baseUrl}; start it with \`nexum serve\``);
    process.exitCode = 1;
    return;
  }
  const { token, chatId, owners } = parsed.config;
  const bridge = createTelegramBridge({ chatId, owners }, { client, call: telegramCaller(token), log });
  const controller = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => controller.abort());
  log(`relaying chat ${chatId} to ${client.baseUrl}`);
  await pollUpdates({
    token,
    signal: controller.signal,
    onUpdate: (update) =>
      void bridge.handleUpdate(update).catch((err: unknown) => log(`update failed: ${String(err)}`)),
    onFailing: () => log("getUpdates is failing (another poller or a webhook on this bot?); retrying every 5s"),
  });
}
