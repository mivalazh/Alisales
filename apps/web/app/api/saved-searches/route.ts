import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth/session';
import {
  createSavedSearch,
  deleteSavedSearch,
  listSavedSearches,
  MAX_SAVED_SEARCHES,
  SavedSearchLimitError,
  updateSavedSearch,
} from '@/lib/data/saved-search-store';
import {
  SAVED_SEARCH_NAME_MAX,
  normalizeSavedSearchPath,
  normalizeSavedSearchQuery,
  parseSavedSearchAlertChannel,
  type SavedSearchAlertChannel,
} from '@/lib/saved-search';
import { dataUnavailableResponse } from '@/lib/http/data-unavailable';

/**
 * Saved searches — a signed-in buyer's filter sets.
 * Every read and write is scoped to the session account; the route never
 * trusts an owner id from the body.
 */
function unauthorized(): NextResponse {
  return NextResponse.json(
    { error: 'برای ذخیره‌ی جستجو وارد حساب خود شوید.' },
    { status: 401 },
  );
}

export async function GET(): Promise<NextResponse> {
  const session = await getSession();
  if (!session) return unauthorized();
  try {
    return NextResponse.json({ searches: await listSavedSearches(session.sub) });
  } catch (error) {
    const unavailable = dataUnavailableResponse(error);
    if (unavailable) return unavailable;
    throw error;
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  const session = await getSession();
  if (!session) return unauthorized();

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: 'بدنه درخواست نامعتبر است.' }, { status: 400 });
  }
  const body = (raw ?? {}) as {
    name?: unknown;
    query?: unknown;
    path?: unknown;
    alertChannel?: unknown;
  };
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, SAVED_SEARCH_NAME_MAX) : '';
  if (!name) {
    return NextResponse.json({ error: 'یک نام برای جستجو بنویسید.' }, { status: 400 });
  }
  const rawQuery = typeof body.query === 'string' ? body.query : '';
  if (rawQuery.length > 600) {
    return NextResponse.json(
      { error: 'پرس‌وجوی ذخیره‌شده بیش از حد طولانی است.' },
      { status: 400 },
    );
  }
  const query = normalizeSavedSearchQuery(rawQuery);
  if (!query) {
    return NextResponse.json(
      { error: 'این جستجو فیلتر یا واژه‌ای ندارد؛ اول یک فیلتر انتخاب کنید.' },
      { status: 400 },
    );
  }
  const path = normalizeSavedSearchPath(body.path);
  let alertChannel: SavedSearchAlertChannel | undefined;
  if (body.alertChannel !== undefined) {
    const parsed = parseSavedSearchAlertChannel(body.alertChannel);
    if (!parsed) {
      return NextResponse.json({ error: 'کانال اعلان نامعتبر است.' }, { status: 400 });
    }
    alertChannel = parsed;
  }

  try {
    const result = await createSavedSearch(session.sub, {
      name,
      query,
      path,
      ...(alertChannel !== undefined ? { alertChannel } : {}),
    });
    return NextResponse.json({ ok: true, ...result }, { status: result.created ? 201 : 200 });
  } catch (error) {
    if (error instanceof SavedSearchLimitError) {
      return NextResponse.json(
        { error: `بیشتر از ${MAX_SAVED_SEARCHES} جستجوی ذخیره‌شده نمی‌توانید داشته باشید.` },
        { status: 400 },
      );
    }
    const unavailable = dataUnavailableResponse(error);
    if (unavailable) return unavailable;
    throw error;
  }
}

export async function PATCH(request: Request): Promise<NextResponse> {
  const session = await getSession();
  if (!session) return unauthorized();

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: 'بدنه درخواست نامعتبر است.' }, { status: 400 });
  }
  const body = (raw ?? {}) as { id?: unknown; name?: unknown; alertChannel?: unknown };
  const id = typeof body.id === 'string' ? body.id : '';
  if (!id) return NextResponse.json({ error: 'شناسه جستجو لازم است.' }, { status: 400 });

  const patch: { name?: string; alertChannel?: SavedSearchAlertChannel } = {};
  if (typeof body.name === 'string') {
    const name = body.name.trim().slice(0, SAVED_SEARCH_NAME_MAX);
    if (!name) return NextResponse.json({ error: 'نام جستجو نمی‌تواند خالی باشد.' }, { status: 400 });
    patch.name = name;
  }
  if (body.alertChannel !== undefined) {
    const alertChannel = parseSavedSearchAlertChannel(body.alertChannel);
    if (!alertChannel) {
      return NextResponse.json({ error: 'کانال اعلان نامعتبر است.' }, { status: 400 });
    }
    patch.alertChannel = alertChannel;
  }
  if (patch.name === undefined && patch.alertChannel === undefined) {
    return NextResponse.json({ error: 'تغییری برای ذخیره فرستاده نشد.' }, { status: 400 });
  }

  try {
    const search = await updateSavedSearch(session.sub, id, patch);
    if (!search) return NextResponse.json({ error: 'جستجو پیدا نشد.' }, { status: 404 });
    return NextResponse.json({ ok: true, search });
  } catch (error) {
    const unavailable = dataUnavailableResponse(error);
    if (unavailable) return unavailable;
    throw error;
  }
}

export async function DELETE(request: Request): Promise<NextResponse> {
  const session = await getSession();
  if (!session) return unauthorized();
  const id = new URL(request.url).searchParams.get('id') ?? '';
  if (!id) return NextResponse.json({ error: 'شناسه جستجو لازم است.' }, { status: 400 });
  try {
    const removed = await deleteSavedSearch(session.sub, id);
    if (!removed) return NextResponse.json({ error: 'جستجو پیدا نشد.' }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (error) {
    const unavailable = dataUnavailableResponse(error);
    if (unavailable) return unavailable;
    throw error;
  }
}
