import { NextResponse } from 'next/server';
import { getSession, clearSessionCookie } from '@/lib/auth/session';
import { admin, deleteAccount } from '@/lib/data/s2-store';
import { deletePassword } from '@/lib/auth/password';

/**
 * DELETE account handler shared by every route alias.
 *
 * The session cookie is the only authority. `deleteAccount` removes the
 * account, its listings, photos, messages and related rows in both hosted and
 * fixture mode; the cookie is always cleared afterwards.
 */
export async function DELETE(request: Request): Promise<NextResponse> {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'برای حذف حساب وارد حساب خود شوید.' }, { status: 401 });
  }

  try {
    await deleteAccount(session.sub);

    // Hosted mode deletes the auth user so the database cascades; fixture mode
    // has no auth user to remove.
    const sb = admin();
    if (sb) {
      const { error } = await sb.auth.admin.deleteUser(session.sub);
      if (error) {
        return NextResponse.json(
          { error: 'حذف حساب انجام نشد؛ دوباره تلاش کنید.' },
          { status: 500 },
        );
      }
    }

    deletePassword(session.phone);
    await clearSessionCookie();
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.warn('[alisales] account deletion failed:', error);
    return NextResponse.json(
      { error: 'حذف حساب انجام نشد؛ دوباره تلاش کنید.' },
      { status: 500 },
    );
  }
}
