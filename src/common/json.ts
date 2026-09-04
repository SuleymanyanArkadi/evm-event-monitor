/** Recursively converts a decoded ethers Result (and any BigInts within it) into
 * a plain, JSON-safe value — BigInt has no JSON representation, so every amount
 * becomes a decimal string instead of silently losing precision as a number. */
export function toJsonSafe(value: unknown): unknown {
  if (typeof value === 'bigint') return value.toString();
  if (value && typeof value === 'object') {
    // ethers' Result extends Array, so this check must come before the plain
    // Array.isArray check below — otherwise named fields (e.g. `pid`, `amount`)
    // are lost in favor of positional-only array output.
    const maybeResult = value as { toObject?: () => Record<string, unknown> };
    if (typeof maybeResult.toObject === 'function') {
      try {
        const obj = maybeResult.toObject();
        return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, toJsonSafe(v)]));
      } catch {
        // Unnamed tuple/array entries make toObject() throw — fall through and
        // serialize positionally instead.
      }
    }
    if (Array.isArray(value)) return value.map(toJsonSafe);
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, toJsonSafe(v)]),
    );
  }
  return value;
}
