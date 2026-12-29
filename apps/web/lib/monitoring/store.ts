import { readJson, writeJson } from '../storage/demo-store';
import { admin } from '../data/s2-store';
import {
  listBookingConfirmationFailures,
  type BookingConfirmationFailureView,
} from '../booking-confirmation-failures';
import { listOwnerAlertFailures, type OwnerAlertFailureView } from '../owner-alert-store';
import {
  MONITOR_MAX_EVENTS,
  isVitalName,
  rateVital,
  summarizeMonitorEvents,
  type MonitorEvent,
  type MonitorSummary,
} from './events';

/**
 * Where monitoring reports land.
 *
 * Three outputs, each useful on its own, none of them a new dependency:
 *
 *  1. A capped ring buffer (newest 500 reports, 7-day retention). A hosted build
 *     writes it to `public.monitor_events`, so every instance reads the same
 *     feed; a fixture build keeps the JSON file, or isolate memory where the
 *     filesystem is read-only.
 *  2. One structured JSON line per report on stdout/stderr, tagged
 *     `[alisales:monitor]`. That is what a platform log viewer (including
 *     `wrangler tail`) reads, and it survives an unreadable table.
 *  3. An optional fire-and-forget POST to `MONITORING_WEBHOOK_URL` when the
 *     operator points it at a collector. Both sides are best-effort: telemetry
 *     must never be the reason a page or an API call fails.
 */

const FILE = 'monitoring.json';
const RETAIN_MS = 7 * 24 * 60 * 60_000;
const FORWARD_TIMEOUT_MS = 2_500;

type Row = Record<string, unknown>;

interface MonitorFile {
  events: MonitorEvent[];
}

/** Stored reports from the fixture store, newest last, trimmed by age and count. */
function load(): MonitorEvent[] {
  let stored: Partial<MonitorFile>;
  try {
    stored = readJson<Partial<MonitorFile>>(FILE, () => ({}));
  } catch {
    return [];
  }
  const events = Array.isArray(stored.events) ? stored.events : [];
  const cutoff = Date.now() - RETAIN_MS;
  const fresh = events.filter((event) => {
    const at = Date.parse(event.at);
    return Number.isFinite(at) && at >= cutoff;
  });
  return fresh.slice(-MONITOR_MAX_EVENTS);
}

/** A `monitor_events` row, back in the shape the summary reads. */
function eventFrom(row: Row): MonitorEvent | null {
  const id = typeof row.id === 'string' ? row.id : '';
  const at = typeof row.at === 'string' ? row.at : '';
  const route = typeof row.route === 'string' ? row.route : '';
  if (!id || !at) return null;

  if (row.kind === 'vital') {
    if (!isVitalName(row.metric)) return null;
    const value = Number(row.value);
    if (!Number.isFinite(value)) return null;
    return {
      kind: 'vital',
      id,
      at,
      route,
      metric: row.metric,
      value,
      // Recomputed from the value: the rating is derived, never trusted from a row.
      rating: rateVital(row.metric, value),
      ...(typeof row.navigation_type === 'string'
        ? { navigationType: row.navigation_type }
        : {}),
    };
  }

  if (row.kind !== 'error') return null;
  return {
    kind: 'error',
    id,
    at,
    route,
    source:
      row.source === 'client' || row.source === 'boundary'
        ? row.source
        : 'server',
    message: typeof row.message === 'string' ? row.message : '',
    ...(typeof row.digest === 'string' ? { digest: row.digest } : {}),
    ...(typeof row.status === 'number' ? { status: row.status } : {}),
  };
}

/** A sanitised report, as a `monitor_events` row. */
function rowFor(event: MonitorEvent): Row {
  const base = { id: event.id, kind: event.kind, at: event.at, route: event.route };
  if (event.kind === 'vital') {
    return {
      ...base,
      source: 'server',
      metric: event.metric,
      value: event.value,
      rating: event.rating,
      navigation_type: event.navigationType ?? null,
    };
  }
  return {
    ...base,
    source: event.source,
    message: event.message,
    digest: event.digest ?? null,
    status: event.status ?? null,
  };
}

/** The shared feed on a hosted build, newest last like the file store. */
async function loadHosted(sb: NonNullable<ReturnType<typeof admin>>): Promise<MonitorEvent[]> {
  const since = new Date(Date.now() - RETAIN_MS).toISOString();
  // Cheap fallback for environments without pg_cron: drop rows past retention
  // so the table cannot grow without bound. Best-effort, never breaks a read.
  try {
    await sb.from('monitor_events').delete().lt('at', since);
  } catch {
    // Telemetry must never fail the request it reports on.
  }
  try {
    const { data, error } = await sb
      .from('monitor_events')
      .select('*')
      .gte('at', since)
      .order('at', { ascending: false })
      .limit(MONITOR_MAX_EVENTS);
    if (error || !Array.isArray(data)) return [];
    const events: MonitorEvent[] = [];
    for (const row of data as Row[]) {
      const event = eventFrom(row);
      if (event) events.push(event);
    }
    return events.reverse();
  } catch {
    // An unreadable table is an empty feed, never a broken admin page.
    return [];
  }
}

function webhookUrl(): string | null {
  const raw = process.env.MONITORING_WEBHOOK_URL?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}

async function forward(events: readonly MonitorEvent[]): Promise<void> {
  const url = webhookUrl();
  if (!url) return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FORWARD_TIMEOUT_MS);
  try {
    await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ source: 'alisales', sentAt: new Date().toISOString(), events }),
      signal: controller.signal,
    });
  } catch {
    // The webhook is a convenience, never a correctness requirement.
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Persist a batch of already-sanitised reports and log them.
 *
 * Awaited by the ingest route so the webhook POST is still alive when the
 * Worker responds; callers that cannot wait (the server error hook) may drop
 * the returned promise.
 */
export async function recordMonitorEvents(events: readonly MonitorEvent[]): Promise<void> {
  if (events.length === 0) return;

  const sb = admin();
  if (sb) {
    // One row per report in the shared table: the feed no longer depends on
    // which instance happened to handle the request.
    try {
      const { error } = await sb
        .from('monitor_events')
        .upsert(events.map(rowFor), { onConflict: 'id' });
      if (error) console.warn('[alisales:monitor] write failed:', error.message);
      // Cheap fallback for environments without pg_cron: drop rows past retention.
      const since = new Date(Date.now() - RETAIN_MS).toISOString();
      await sb.from('monitor_events').delete().lt('at', since);
    } catch {
      // Telemetry must never fail the request it reports on.
    }
  } else {
    try {
      writeJson(FILE, { events: [...load(), ...events].slice(-MONITOR_MAX_EVENTS) });
    } catch {
      // A full disk or a read-only isolate must not break the request.
    }
  }

  for (const event of events) {
    const line = `[alisales:monitor] ${JSON.stringify(event)}`;
    if (event.kind === 'error') console.warn(line);
    else console.info(line);
  }

  await forward(events);
}

export interface MonitorConfig {
  /** Host of the configured collector, if any. Never the full URL. */
  webhookHost: string | null;
  /** Public uptime/target URL, when the operator records one. */
  uptimeUrl: string | null;
}

export interface MonitorSnapshot extends MonitorSummary {
  /** Open customer booking-confirmation failures; no phone or payload. */
  bookingConfirmationFailures: BookingConfirmationFailureView[];
  /** Open owner-alert failures available for retry; no contact payload. */
  ownerAlertFailures: OwnerAlertFailureView[];
  config: MonitorConfig;
}

export function monitorConfig(): MonitorConfig {
  let webhookHost: string | null = null;
  const url = webhookUrl();
  if (url) {
    try {
      webhookHost = new URL(url).host;
    } catch {
      webhookHost = null;
    }
  }
  return {
    webhookHost,
    uptimeUrl: process.env.MONITORING_UPTIME_URL?.trim() || null,
  };
}

/** The read model behind `/api/monitor` (GET) and `/admin/monitoring`. */
export async function monitorSnapshot(windowHours?: number): Promise<MonitorSnapshot> {
  const sb = admin();
  const events = sb ? await loadHosted(sb) : load();
  const [bookingConfirmationFailures, ownerAlertFailures] = await Promise.all([
    listBookingConfirmationFailures(50).catch(() => []),
    listOwnerAlertFailures(50).catch(() => []),
  ]);
  return {
    ...summarizeMonitorEvents(events, windowHours ? { windowHours } : {}),
    bookingConfirmationFailures,
    ownerAlertFailures,
    config: monitorConfig(),
  };
}
