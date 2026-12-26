import type { ListingPublish, PartListingPublish } from '@alisales/schemas';

export type PublishKind = 'vehicle' | 'part';

/**
 * One stable key per publish attempt on the client.
 *
 * The form keeps this key across failed submits so a retry with a newly
 * uploaded photo still reaches the same listing instead of inserting another.
 * A successful publish or «post another listing» starts a new key.
 */
export function createPublishIdempotencyKey(): string {
  const randomUuid = globalThis.crypto?.randomUUID;
  if (typeof randomUuid === 'function') return randomUuid.call(globalThis.crypto);
  return `publish-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Stable JSON for fingerprinting: object keys are sorted at every depth. */
function stableStringify(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : stableStringify(item))).join(',')}]`;
  }
  switch (typeof value) {
    case 'string':
    case 'number':
    case 'boolean':
      return JSON.stringify(value);
    case 'object': {
      const record = value as Record<string, unknown>;
      return `{${Object.keys(record)
        .filter((key) => record[key] !== undefined)
        .sort()
        .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
        .join(',')}}`;
    }
    default:
      return 'null';
  }
}

/**
 * Key a publish request.
 *
 * An explicit `Idempotency-Key` header wins, so a client can keep one key
 * across retries. Without the header the seller + parsed payload form a stable
 * key: a double submit or network retry sends the same body, while a new draft
 * (new uploaded photo paths, fields, or key) creates a new listing.
 */
export function publishIdempotencyKey(
  request: Request,
  sellerId: string,
  kind: PublishKind,
  payload: ListingPublish | PartListingPublish,
): { key: string } | { error: string } {
  const header = request.headers.get('idempotency-key');
  if (header !== null) {
    const trimmed = header.trim();
    if (!trimmed || trimmed.length > 200 || !/^[\x21-\x7e]+$/.test(trimmed)) {
      return { error: 'شناسه‌ی درخواست نامعتبر است.' };
    }
    return { key: `header:${trimmed}` };
  }
  return { key: `payload:${stableStringify({ sellerId, kind, payload })}` };
}

/**
 * Deterministic public slug for an idempotent publish.
 *
 * The same seller, kind and key always produce the same slug. `listings.slug`
 * is unique in Postgres, so even two workers or isolates that miss each other's
 * pre-check cannot both create a listing.
 */
export async function publishSlugFor(
  kind: PublishKind,
  sellerId: string,
  key: string,
): Promise<string> {
  const input = new TextEncoder().encode(`${sellerId}\n${kind}\n${key}`);
  const digest = await crypto.subtle.digest('SHA-256', input);
  const hash = Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 24);
  return `${kind === 'part' ? 'part' : 'car'}-${hash}`;
}
