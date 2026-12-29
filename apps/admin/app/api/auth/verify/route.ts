/**
 * Admin-origin copy of the storefront verify endpoint. It re-exports the exact
 * storefront handler so sign-in logic and contracts stay in one place, while
 * the resulting session cookie belongs to the admin host.
 */
export { POST } from '@/app/api/auth/verify/route';
