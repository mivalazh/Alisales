import {
  inferBodyType,
  toLegacyColorSlug,
  type ListingPhoto,
  type ListingPublish,
  type PartListingPublish,
} from '@alisales/schemas';
import { admin } from './s2-store';
import type { ListingCardData } from './listings';
import { addDevListing, devListings } from './dev-store';
import { devPhotoUrl, isOwnedPhotoPath, orderedPhotoRows } from './photo-rules';

/**
 * Listing publish/edit pipeline (S2 + hosted persistence).
 *
 * - Hosted mode (SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY): writes the real
 *   rows through one `publish_listing` database transaction — `vehicles` +
 *   `listings` for cars, `listings(kind='part')` + `part_details` for parts.
 *   `state` is written as `active` and published_at set immediately (C6); the
 *   column default stays `draft`.
 * - Fixture mode: the route hands over a prepared card for the local dev store.
 *
 * Photos: the browser uploads the compressed WebP bytes to `/api/photos` first
 * and submits `{sellerId}/{uuid}.webp` paths. This module stores those paths as
 * ordered `listing_photos` rows (position 0 = cover), so cards and the detail
 * gallery render the real images. Every path must sit inside the seller's own
 * folder — anything else is refused instead of written.
 */

export interface HostedPublishInput {
  kind: 'vehicle' | 'part';
  data: ListingPublish | PartListingPublish;
  sellerId: string;
  /** Deterministic slug from the publish idempotency key, when provided. */
  slug?: string;
}

export interface ListingPatch {
  priceIRR?: number;
  description?: string;
  city?: string;
  allowPhoneReveal?: boolean;
  photos?: ListingPhoto[];
  /** Toman-only price preference (fixture store keeps it; hosted needs a column). */
  hideAed?: boolean;
  /** Vehicle VIN; null clears it. Written to the linked vehicles row. */
  vin?: string | null;
}

export type UpdateResult =
  | {
      ok: true;
      /** Present when this edit lowered the price; the route alerts saved searches. */
      priceDrop?: { previousPriceIRR: number; priceIRR: number };
    }
  | { ok: false; status: 400 | 403 | 404 | 500; message: string };

function numberOrNull(value: unknown): number | null {
  return value === null || value === undefined ? null : Number(value);
}

function slugFor(kind: 'vehicle' | 'part'): string {
  const stamp = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 8);
  return `${kind === 'part' ? 'part' : 'car'}-${stamp}${rand}`;
}

/** Rejects a photo set that references another seller's folder. */
function assertPhotoOwnership(photos: readonly ListingPhoto[], sellerId: string): void {
  for (const photo of photos) {
    if (!isOwnedPhotoPath(photo.path, sellerId)) {
      throw new Error('photo path does not belong to seller');
    }
  }
}

async function insertPhotoRows(
  sb: NonNullable<ReturnType<typeof admin>>,
  listingId: string,
  photos: readonly ListingPhoto[],
  /** Bucket of a photo the edit kept unchanged, keyed by its storage path. */
  bucketByPath?: ReadonlyMap<string, string>,
): Promise<string | null> {
  const rows = orderedPhotoRows(photos).map((row) => ({
    listing_id: listingId,
    ...row,
    // A kept photo stays in the bucket it was uploaded to; a new upload takes
    // the column default (`photos`). Without this an edit would silently move
    // an old cover from `listing-photos` to a bucket that has no such object.
    ...(bucketByPath?.get(row.storage_path)
      ? { bucket: bucketByPath.get(row.storage_path) as string }
      : {}),
  }));
  if (rows.length === 0) return null;
  const inserted = await sb.from('listing_photos').insert(rows);
  return inserted.error ? inserted.error.message : null;
}

/**
 * Publish one listing into Supabase. Returns the public slug.
 * Throws on any database error — the route turns that into a 500 and never
 * reports a listing that was not written.
 */
export async function publishHosted(input: HostedPublishInput): Promise<string> {
  const sb = admin();
  if (!sb) throw new Error('publishHosted called without Supabase credentials');

  const { data } = input;
  assertPhotoOwnership(data.photos, input.sellerId);
  const slug = input.slug ?? slugFor(input.kind);

  // A retry of an already-published key must return the first listing instead
  // of inserting another one. The slug is deterministic per seller + key.
  if (input.slug) {
    const existing = await sb
      .from('listings')
      .select('id, created_by')
      .eq('slug', slug)
      .maybeSingle();
    if (existing.error) {
      throw new Error(`check existing listing failed: ${existing.error.message}`);
    }
    if (existing.data && String(existing.data.created_by) === input.sellerId) {
      return slug;
    }
  }

  const publishedAt = new Date();
  const base = {
    kind: input.kind,
    sellerId: input.sellerId,
    slug,
    showroomId: data.showroomId ?? null,
    priceIRR: data.priceIRR,
    city: data.city,
    description: data.description,
    allowPhoneReveal: data.allowPhoneReveal,
    publishedAt: publishedAt.toISOString(),
    expiresAt: new Date(publishedAt.getTime() + 90 * 24 * 3600 * 1000).toISOString(),
    photos: orderedPhotoRows(data.photos),
  };

  let payload: Record<string, unknown>;
  if (input.kind === 'vehicle') {
    const vehicle = (data as ListingPublish).vehicle;
    const category = data.category ?? 'car';
    payload = {
      ...base,
      vehicle: {
        brand: vehicle.brand,
        model: vehicle.model,
        trim: vehicle.trim,
        year: vehicle.year,
        mileage_km: vehicle.mileageKm,
        gearbox: vehicle.gearbox,
        fuel: vehicle.fuel,
        // The hosted column is still the colour enum; the seller's exact words
        // live on the card in fixture mode.
        color: toLegacyColorSlug(vehicle.color),
        condition: vehicle.condition,
        plate_type: vehicle.plateType,
        // Category + specs: without these a hosted motorcycle or excavator
        // would read back as a car and could never reach its own page (0014).
        category,
        // The seller may skip the optional body-class pick. Storing the same
        // model inference the grid uses keeps the SQL body filter (which reads
        // the column) from hiding a brand-new row the way 0016 un-hides legacy
        // ones; a bike or machine has no body class at all.
        body_type: category === 'car' ? (vehicle.bodyType ?? inferBodyType(vehicle.model)) : null,
        engine_cc: data.category === 'motorcycle' ? (data.engineCc ?? null) : null,
        bike_type: data.category === 'motorcycle' ? (data.bikeType ?? null) : null,
        heavy_type: data.category === 'heavy' ? (data.heavyType ?? null) : null,
        working_hours: data.category === 'heavy' ? (data.workingHours ?? null) : null,
        // Seller-declared condition facts, so hosted filters can match them.
        third_party_insurance: vehicle.thirdPartyInsurance,
        third_party_months: vehicle.thirdPartyMonths,
        body_insurance: vehicle.bodyInsurance,
        body_months: vehicle.bodyMonths,
        paint_condition: vehicle.paintCondition,
        chassis_condition: vehicle.chassisCondition,
        technical_inspection: vehicle.technicalInspection,
        is_journal_photo: vehicle.isJournalPhoto,
        inspection_sheet_url: vehicle.inspectionSheetUrl,
        inspection_note: vehicle.inspectionNote,
        vin: vehicle.vin ?? null,
      },
    };
  } else {
    const part = data as PartListingPublish;
    payload = {
      ...base,
      part: {
        category: part.category,
        title: part.title,
        origin: part.origin,
        condition: part.condition,
        part_number: part.partNumber,
        compatibility: part.compatibility,
        warranty: part.warranty,
      },
    };
  }

  const published = await sb.rpc('publish_listing', { p_payload: payload });
  if (published.error) {
    // Two concurrent workers can both miss the pre-check; the unique slug
    // picks one winner. The transaction rolled back the loser's rows, so the
    // same published listing can be returned safely.
    if (input.slug && published.error.code === '23505') {
      const existing = await sb
        .from('listings')
        .select('id, created_by')
        .eq('slug', slug)
        .maybeSingle();
      if (!existing.error && existing.data && String(existing.data.created_by) === input.sellerId) {
        return slug;
      }
    }
    const failure = new Error(
      `publish listing failed: ${published.error.message}`,
    ) as Error & { code?: string };
    if (published.error.code) failure.code = published.error.code;
    throw failure;
  }

  return typeof published.data === 'string' ? published.data : slug;
}

/**
 * Edit a listing's editable fields and photo set (hosted mode).
 *
 * Ownership is resolved from the `listings` row, never from the request body.
 * A photo set replaces the previous one atomically in effect: the old rows are
 * read first and restored if the new insert fails.
 */
export async function updateHostedListing(input: {
  id: string;
  sellerId: string;
  patch: ListingPatch;
}): Promise<UpdateResult> {
  const sb = admin();
  if (!sb) return { ok: false, status: 500, message: 'hosted mode required' };

  const existing = await sb
    .from('listings')
    .select('id, created_by, vehicle_id, kind, price_irr')
    .eq('id', input.id)
    .maybeSingle();
  if (existing.error) {
    return { ok: false, status: 500, message: existing.error.message };
  }
  if (!existing.data) return { ok: false, status: 404, message: 'listing not found' };
  if (String(existing.data.created_by) !== input.sellerId) {
    return { ok: false, status: 403, message: 'not the owner' };
  }

  const { patch } = input;
  if (patch.photos) {
    try {
      assertPhotoOwnership(patch.photos, input.sellerId);
    } catch {
      return { ok: false, status: 403, message: 'photo path does not belong to seller' };
    }
  }

  const previousPriceIRR = numberOrNull(existing.data.price_irr);
  const priceDrop =
    patch.priceIRR !== undefined && previousPriceIRR !== null && patch.priceIRR < previousPriceIRR
      ? { previousPriceIRR, priceIRR: patch.priceIRR }
      : null;

  const vehicleId = existing.data.vehicle_id ? String(existing.data.vehicle_id) : null;
  if (patch.vin !== undefined && (existing.data.kind === 'part' || !vehicleId)) {
    return { ok: false, status: 400, message: 'VIN is only for vehicle listings' };
  }

  const fields: Record<string, unknown> = {};
  if (patch.priceIRR !== undefined) fields.price_irr = patch.priceIRR;
  if (patch.description !== undefined) fields.description = patch.description;
  if (patch.city !== undefined) fields.city = patch.city;
  if (patch.allowPhoneReveal !== undefined) fields.allow_phone_reveal = patch.allowPhoneReveal;

  if (Object.keys(fields).length > 0) {
    const updated = await sb.from('listings').update(fields).eq('id', input.id);
    if (updated.error) {
      return { ok: false, status: 500, message: updated.error.message };
    }
  }

  if (patch.vin !== undefined) {
    const updatedVehicle = await sb
      .from('vehicles')
      .update({ vin: patch.vin })
      .eq('id', vehicleId as string);
    if (updatedVehicle.error) {
      return { ok: false, status: 500, message: updatedVehicle.error.message };
    }
  }

  if (patch.photos) {
    const previous = await sb
      .from('listing_photos')
      .select('storage_path, bucket, position, mime, bytes, width, height')
      .eq('listing_id', input.id);
    const previousRows = (previous.data ?? []) as Array<{
      storage_path: string;
      bucket: string | null;
      position: number;
      mime: string;
      bytes: number;
      width: number;
      height: number;
    }>;
    const keptBuckets = new Map<string, string>();
    for (const row of previousRows) {
      if (row.bucket) keptBuckets.set(row.storage_path, row.bucket);
    }
    const removed = await sb.from('listing_photos').delete().eq('listing_id', input.id);
    if (removed.error) {
      return { ok: false, status: 500, message: removed.error.message };
    }
    const photoError = await insertPhotoRows(sb, input.id, patch.photos, keptBuckets);
    if (photoError) {
      if (previousRows.length > 0) {
        await sb
          .from('listing_photos')
          .insert(previousRows.map((row) => ({ listing_id: input.id, ...row })));
      }
      return { ok: false, status: 500, message: photoError };
    }
  }

  return { ok: true, ...(priceDrop ? { priceDrop } : {}) };
}

/** Fixture-mode publish: same response shape, local JSON store. */
export function publishFixture(card: ListingCardData): string {
  // Same key, same slug: a retry must not add a second copy to the demo store.
  if (devListings().some((listing) => listing.slug === card.slug)) return card.slug;
  addDevListing(card);
  return card.slug;
}

/** Dev card cover/gallery URLs for a photo set (fixture mode only). */
export function devPhotoUrls(photos: readonly ListingPhoto[]): { coverUrl: string | null; photos: string[] } {
  const ordered = orderedPhotoRows(photos);
  return {
    coverUrl: ordered[0] ? devPhotoUrl(ordered[0].storage_path) : null,
    photos: ordered.map((row) => devPhotoUrl(row.storage_path)),
  };
}
