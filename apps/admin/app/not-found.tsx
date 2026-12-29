import Link from 'next/link';

export default function AdminNotFound() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 px-4 text-center">
      <p className="text-5xl font-extrabold text-ink">404</p>
      <h1 className="text-lg font-extrabold">صفحه پیدا نشد</h1>
      <p className="text-xs leading-6 text-muted">
        این نشانی وجود ندارد یا دسترسی به آن برای حساب شما مجاز نیست.
      </p>
      <Link href="/" className="btn-cta min-h-11 px-5 text-sm">
        بازگشت به پنل مدیریت
      </Link>
    </main>
  );
}
