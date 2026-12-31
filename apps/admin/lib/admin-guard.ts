import { adminGate as sharedAdminGate } from '@/lib/admin/guard';
import { hasValidAdminBinding, observeAdminAccess } from './admin-session';

/**
 * Admin-app gate on top of the shared storefront access rules.
 *
 * The shared rules stay unchanged for the storefront's own endpoints. On the
 * admin host, an allow-listed account must also carry the binding issued by
 * the admin login route. When access changes (for example, the phone is added
 * to `ADMIN_PHONES` later, or the list is edited), the old session has no
 * matching binding and is treated as a guest until the owner signs in again.
 */
export async function adminGate() {
  const gate = await sharedAdminGate();
  if (gate.access !== 'admin' || !gate.session) {
    if (gate.access === 'forbidden') await observeAdminAccess();
    return gate;
  }
  if (!(await hasValidAdminBinding(gate.session))) {
    return { session: null, access: 'guest' as const };
  }
  return gate;
}

export async function adminSession() {
  const { session, access } = await adminGate();
  return access === 'admin' ? session : null;
}
