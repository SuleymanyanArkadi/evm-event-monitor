import type { Context } from 'telegraf';

/** Telegraf gives no built-in arg parsing beyond the raw message text — this
 * pulls out the first whitespace-separated token after the command itself. */
export function firstArg(ctx: Context): string | null {
  const message = ctx.message;
  if (!message || !('text' in message)) return null;
  const parts = message.text.trim().split(/\s+/);
  return parts[1] ?? null;
}

export function chatIdOf(ctx: Context): bigint | null {
  const id = ctx.chat?.id;
  return id === undefined ? null : BigInt(id);
}
