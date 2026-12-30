import { cookies } from 'next/headers';
import { POST as storefrontVerify } from '@/app/api/auth/verify/route';
import { SESSION_COOKIE, verifySessionToken } from '@/lib/auth/session';
import {
  adminAccessForPhone,
  clearAdminBinding,
  issueAdminBinding,
} from '../../../../lib/admin-session';

/**
 * Admin-host verify endpoint.
 *
 * The storefront handler performs the unchanged OTP verification and sets the
 * normal session cookie on this host. After success, this wrapper rotates the
 * admin access binding: admins get a fresh binding tied to the new session,
 * while any account that is not allowed gets the previous binding removed.
 */
export async function POST(request: Request): Promise<Response> {
  const response = await storefrontVerify(request);
  if (!response.ok) return response;

  try {
    const jar = await cookies();
    const token = jar.get(SESSION_COOKIE)?.value;
    const session = token ? await verifySessionToken(token) : null;
    if (!session || !token || adminAccessForPhone(session.phone) !== 'admin') {
      await clearAdminBinding();
      return response;
    }
    if (!(await issueAdminBinding(session, token))) {
      await clearAdminBinding();
    }
  } catch {
    // Do not report a successful OTP as failed if cookie bookkeeping breaks;
    // without the binding the admin pages simply ask for a fresh login.
    try {
      await clearAdminBinding();
    } catch {
      // Ignore cookie-store failures outside a request context.
    }
  }

  return response;
}
