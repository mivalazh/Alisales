import { readJson, writeJson } from '../storage/demo-store';
import { admin } from './s2-store';
import { deleteMediaUrl } from './media-store';
import { legacyBookingReference, newBookingReference } from '../inspection-booking';

/**
 * Platform flows: user story submissions, workshop inspection bookings, the
 * story paywall setting and the AI assistant's topic counters.
 *
 * Fixture mode keeps the old demo-store behavior so the whole flow remains
 * reviewable offline. Hosted mode uses Supabase tables, so stories, bookings,
 * tickets and counters survive redeploys and are shared across Worker isolates.
 * These functions are async in both modes.
 */

export interface StorySubmission {
  id: string;
  title: string;
  /** Public URL in the `story-media` bucket. */
  mediaUrl: string;
  mediaKind: 'image' | 'video';
  authorId: string;
  authorName: string;
  /** Optional listing the story points at. */
  listingSlug: string | null;
  createdAt: string;
  status: 'pending' | 'approved' | 'rejected';
}

export interface InspectionBooking {
  id: string;
  name: string;
  phone: string;
  /** ISO date (YYYY-MM-DD) and a time label («۱۰:۳۰»). */
  date: string;
  time: string;
  vehicle: string;
  listingSlug: string | null;
  listingTitle: string | null;
  note: string | null;
  /** Customer-facing reference code, e.g. INS-7K3M-9Q2X. */
  referenceCode: string;
  createdAt: string;
  status: 'pending' | 'confirmed' | 'done' | 'cancelled';
}

export interface AdminSettings {
  /** false = free launch stories; true = subscription/paywall guard. */
  storyPaidGuard: boolean;
}

interface PlatformData {
  stories: StorySubmission[];
  inspections: InspectionBooking[];
  settings: AdminSettings;
  faqs: Record<string, number>;
}

const FILE = 'platform.json';
const STORY_COLUMNS =
  'id, title, media_url, media_kind, author_id, author_name, listing_slug, created_at, status';
const INSPECTION_COLUMNS =
  'id, name, phone, date, time, vehicle, listing_slug, listing_title, note, reference_code, created_at, status';

const DEFAULTS: PlatformData = {
  stories: [],
  inspections: [],
  settings: { storyPaidGuard: false },
  faqs: {},
};

function read(): PlatformData {
  const raw = readJson<Partial<PlatformData>>(FILE, () => ({}));
  return {
    ...DEFAULTS,
    ...raw,
    inspections: (raw.inspections ?? []).map((booking) => ({
      ...booking,
      referenceCode: booking.referenceCode || legacyBookingReference(booking.id),
    })),
    settings: { ...DEFAULTS.settings, ...(raw.settings ?? {}) },
    faqs: { ...(raw.faqs ?? {}) },
  };
}

function write(data: PlatformData): void {
  writeJson(FILE, data);
}

interface StoryRow {
  id: string;
  title: string;
  media_url: string;
  media_kind: 'image' | 'video';
  author_id: string;
  author_name: string;
  listing_slug: string | null;
  created_at: string;
  status: StorySubmission['status'];
}

function mapStory(row: StoryRow): StorySubmission {
  return {
    id: row.id,
    title: row.title,
    mediaUrl: row.media_url,
    mediaKind: row.media_kind,
    authorId: row.author_id,
    authorName: row.author_name,
    listingSlug: row.listing_slug,
    createdAt: row.created_at,
    status: row.status,
  };
}

interface InspectionRow {
  id: string;
  name: string;
  phone: string;
  date: string;
  time: string;
  vehicle: string;
  listing_slug: string | null;
  listing_title: string | null;
  note: string | null;
  reference_code?: string | null;
  created_at: string;
  status: InspectionBooking['status'];
}

function mapInspection(row: InspectionRow): InspectionBooking {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    date: row.date,
    time: row.time,
    vehicle: row.vehicle,
    listingSlug: row.listing_slug,
    listingTitle: row.listing_title,
    note: row.note,
    referenceCode: row.reference_code || legacyBookingReference(row.id),
    createdAt: row.created_at,
    status: row.status,
  };
}

// ── Settings ────────────────────────────────────────────────────────────────

export async function adminSettings(): Promise<AdminSettings> {
  const sb = admin();
  if (!sb) return read().settings;
  const { data } = await sb
    .from('platform_settings')
    .select('story_paid_guard')
    .eq('singleton', true)
    .maybeSingle();
  return { storyPaidGuard: Boolean(data?.story_paid_guard) };
}

export async function setStoryPaidGuard(enabled: boolean): Promise<AdminSettings> {
  const sb = admin();
  if (!sb) {
    const data = read();
    data.settings = { ...data.settings, storyPaidGuard: enabled };
    write(data);
    return data.settings;
  }
  const { data, error } = await sb
    .from('platform_settings')
    .upsert(
      { singleton: true, story_paid_guard: enabled },
      { onConflict: 'singleton' },
    )
    .select('story_paid_guard')
    .single();
  if (error || !data) {
    throw new Error(`save platform settings failed: ${error?.message ?? 'no row returned'}`);
  }
  return { storyPaidGuard: Boolean(data.story_paid_guard) };
}

// ── Stories ─────────────────────────────────────────────────────────────────

export async function listStories(
  status?: StorySubmission['status'],
): Promise<StorySubmission[]> {
  const sb = admin();
  if (!sb) {
    const all = read().stories;
    return (status ? all.filter((s) => s.status === status) : all)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 200);
  }
  try {
    let query = sb
      .from('story_submissions')
      .select(STORY_COLUMNS)
      .order('created_at', { ascending: false })
      .limit(200);
    if (status) query = query.eq('status', status);
    const { data, error } = await query;
    if (error) throw new Error(error.message);
    return ((data ?? []) as StoryRow[]).map(mapStory);
  } catch (error) {
    // Missing story table/column must not blank the catalogue or crash the page.
    console.warn('[alisales] story store unavailable; using local stories:', error);
    const all = read().stories;
    return (status ? all.filter((s) => s.status === status) : all)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 200);
  }
}

/** One story row by id — ownership checks happen in the route. */
export async function storyById(id: string): Promise<StorySubmission | null> {
  const sb = admin();
  if (!sb) return read().stories.find((story) => story.id === id) ?? null;
  const { data, error } = await sb
    .from('story_submissions')
    .select(STORY_COLUMNS)
    .eq('id', id)
    .maybeSingle();
  if (error) throw new Error(`read story failed: ${error.message}`);
  return data ? mapStory(data as StoryRow) : null;
}

/** A seller's own stories, newest first — the profile list and its delete UI. */
export async function listStoriesByAuthor(
  authorId: string,
  status?: StorySubmission['status'],
): Promise<StorySubmission[]> {
  const all = await listStories(status);
  return all.filter((story) => story.authorId === authorId);
}

export async function addStory(
  input: Omit<StorySubmission, 'id' | 'createdAt' | 'status'>,
): Promise<StorySubmission> {
  const sb = admin();
  if (!sb) {
    const data = read();
    const story: StorySubmission = {
      ...input,
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      // The paid guard, when enabled, holds stories for approval; free launch
      // stories go live immediately.
      status: data.settings.storyPaidGuard ? 'pending' : 'approved',
    };
    data.stories = [...data.stories, story].slice(-200);
    write(data);
    return story;
  }

  const settings = await adminSettings();
  const { data, error } = await sb
    .from('story_submissions')
    .insert({
      title: input.title,
      media_url: input.mediaUrl,
      media_kind: input.mediaKind,
      author_id: input.authorId,
      author_name: input.authorName,
      listing_slug: input.listingSlug,
      status: settings.storyPaidGuard ? 'pending' : 'approved',
    })
    .select(STORY_COLUMNS)
    .single();
  if (error || !data) {
    // The route needs the Postgres code to recognise a stale author_id (23503)
    // and answer 401 instead of 500.
    const failure = new Error(
      `create story failed: ${error?.message ?? 'no row returned'}`,
    ) as Error & { code?: string };
    if (error?.code) failure.code = error.code;
    throw failure;
  }
  return mapStory(data as StoryRow);
}

export async function decideStorySubmission(
  id: string,
  decision: StorySubmission['status'],
): Promise<void> {
  const sb = admin();
  if (!sb) {
    const data = read();
    data.stories = data.stories.map((s) => (s.id === id ? { ...s, status: decision } : s));
    write(data);
    return;
  }
  const { error } = await sb.from('story_submissions').update({ status: decision }).eq('id', id);
  if (error) throw new Error(`update story failed: ${error.message}`);
}

export async function deleteStorySubmission(id: string): Promise<void> {
  const sb = admin();
  if (!sb) {
    const data = read();
    const mediaUrl = data.stories.find((s) => s.id === id)?.mediaUrl;
    data.stories = data.stories.filter((s) => s.id !== id);
    write(data);
    await deleteMediaUrl(mediaUrl);
    return;
  }
  const { data: story } = await sb
    .from('story_submissions')
    .select('media_url')
    .eq('id', id)
    .maybeSingle();
  const { error } = await sb.from('story_submissions').delete().eq('id', id);
  if (error) throw new Error(`delete story failed: ${error.message}`);
  await deleteMediaUrl((story as { media_url?: string } | null)?.media_url);
}

// ── Inspection bookings ─────────────────────────────────────────────────────

export async function listInspections(): Promise<InspectionBooking[]> {
  const sb = admin();
  if (!sb) {
    return [...read().inspections]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 500);
  }
  const { data } = await sb
    .from('inspection_bookings')
    .select(INSPECTION_COLUMNS)
    .order('created_at', { ascending: false })
    .limit(500);
  return ((data ?? []) as InspectionRow[]).map(mapInspection);
}

export async function addInspection(
  input: Omit<InspectionBooking, 'id' | 'createdAt' | 'status' | 'referenceCode'>,
): Promise<InspectionBooking> {
  const sb = admin();
  if (!sb) {
    const data = read();
    const booking: InspectionBooking = {
      ...input,
      id: crypto.randomUUID(),
      referenceCode: newBookingReference(),
      createdAt: new Date().toISOString(),
      status: 'pending',
    };
    data.inspections = [...data.inspections, booking].slice(-500);
    write(data);
    return booking;
  }
  let lastError: { message?: string } | null = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { data, error } = await sb
      .from('inspection_bookings')
      .insert({
        name: input.name,
        phone: input.phone,
        date: input.date,
        time: input.time,
        vehicle: input.vehicle,
        listing_slug: input.listingSlug,
        listing_title: input.listingTitle,
        note: input.note,
        reference_code: newBookingReference(),
        status: 'pending',
      })
      .select(INSPECTION_COLUMNS)
      .single();
    if (!error && data) return mapInspection(data as InspectionRow);
    lastError = error;
    if (error?.code !== '23505') break;
  }
  throw new Error(`create inspection failed: ${lastError?.message ?? 'no row returned'}`);
}

export async function updateInspection(
  id: string,
  status: InspectionBooking['status'],
): Promise<InspectionBooking | null> {
  const sb = admin();
  if (!sb) {
    const data = read();
    let found: InspectionBooking | null = null;
    data.inspections = data.inspections.map((booking) => {
      if (booking.id !== id) return booking;
      found = { ...booking, status };
      return found;
    });
    write(data);
    return found;
  }
  const { data } = await sb
    .from('inspection_bookings')
    .update({ status })
    .eq('id', id)
    .select(INSPECTION_COLUMNS)
    .maybeSingle();
  return data ? mapInspection(data as InspectionRow) : null;
}

// ── Assistant FAQ counters ──────────────────────────────────────────────────

const SEEDED_FAQ: Record<string, number> = {
  'خودروی ارزان کیش': 18,
  'فرق پلاک منطقه آزاد و گذر موقت': 15,
  'چک‌لیست کارشناسی پیش از خرید': 12,
  'قطعات استوک اصل': 9,
  'اجاره خودرو در کیش': 7,
};

export async function trackFaq(topic: string): Promise<void> {
  const sb = admin();
  if (!sb) {
    const data = read();
    data.faqs = { ...data.faqs, [topic]: (data.faqs[topic] ?? 0) + 1 };
    write(data);
    return;
  }
  try {
    const { error } = await sb.rpc('increment_faq_topic', { topic_name: topic });
    if (error) console.warn('[alisales] faq counter unavailable:', error.message);
  } catch (error) {
    console.warn('[alisales] faq counter unavailable:', error);
  }
}

/** Most-asked analysed topics, seeded so the chip bar is useful on day one. */
export async function topFaqTopics(limit = 5): Promise<string[]> {
  const sb = admin();
  let counts: Record<string, number> = read().faqs;
  if (sb) {
    try {
      const { data } = await sb.from('ai_faq_counts').select('topic, count');
      counts = ((data ?? []) as Array<{ topic: string; count: number }>).reduce<
        Record<string, number>
      >((acc, row) => {
        acc[row.topic] = Number(row.count);
        return acc;
      }, {});
    } catch {
      counts = read().faqs;
    }
  }
  return Object.entries({ ...SEEDED_FAQ, ...counts })
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([topic]) => topic);
}
