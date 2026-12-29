import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import '@fontsource-variable/vazirmatn';
import './globals.css';
import { LocaleProvider } from '@/lib/i18n';

export const metadata: Metadata = {
  title: {
    default: 'پنل مدیریت | Ali Sales',
    template: '%s | پنل مدیریت Ali Sales',
  },
  description: 'پنل مدیریت علی‌سیلز',
  robots: { index: false, follow: false },
};

export default function AdminRootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="fa" dir="rtl" suppressHydrationWarning>
      <body className="min-h-dvh bg-page font-sans text-ink antialiased">
        <LocaleProvider>{children}</LocaleProvider>
      </body>
    </html>
  );
}
