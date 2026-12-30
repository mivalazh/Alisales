import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { adminGate } from '../../lib/admin-guard';
import { AdminLoginForm } from '../../components/AdminLoginForm';

export const metadata: Metadata = {
  title: 'ورود به پنل مدیریت',
  robots: { index: false, follow: false },
};

function safeNext(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw || !raw.startsWith('/') || raw.startsWith('//')) return '/';
  return raw;
}

export default async function AdminLoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { session, access } = await adminGate();
  if (access === 'admin' && session) redirect('/');
  const params = await searchParams;
  return <AdminLoginForm next={safeNext(params.next)} />;
}
