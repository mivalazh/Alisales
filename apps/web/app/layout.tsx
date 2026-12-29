import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import '@fontsource-variable/vazirmatn';
import './globals.css';
import { INITIAL_SPLASH_CSS } from './initial-splash';
import { Header } from '@/components/Header';
import { AppFooter } from '@/components/AppFooter';
import { BottomNav } from '@/components/BottomNav';
import { DeferredAssistant } from '@/components/DeferredAssistant';
import { AppRuntime } from '@/components/AppRuntime';
import { LaunchSplash } from '@/components/LaunchSplash';
import { WebVitalsReporter } from '@/components/WebVitalsReporter';
import { BackToTop } from '@/components/BackToTop';
import { themeBootstrapScript } from '@/components/ThemeToggle';
import { catalogViewBootstrapScript } from '@/lib/catalog-view';
import { PriceUnitProvider } from '@/components/PriceUnitProvider';
import { LocaleProvider } from '@/lib/i18n';
import { RateProvider } from '@/components/RateProvider';
import { getAedRate } from '@/lib/data/rate-store';
import { absoluteUrl, SITE_URL } from '@/lib/seo';

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || SITE_URL;

/**
 * Solid cream launch image for iOS.
 *
 * iOS draws its own white web-view background until the first paint, which is
 * the 4–5s white flash on a cold PWA launch. A `apple-touch-startup-image`
 * takes over that window: a 64×64 PNG of the warm brand canvas (#F4F1EC),
 * stretched to the device, so the app opens on cream instead of white. It is
 * inlined as a data URI (138 bytes) rather than shipped as a file per device
 * size, and the media queries pick the matching portrait geometry.
 */
const SPLASH_IMAGE =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAUUlEQVR42u3PMQ0AMAgAMJh/qTwkCJgKDpLWQXO64rIXxwkICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAjs+yeSA1GhmyR6AAAAAElFTkSuQmCC';

const STARTUP_IMAGES = [
  '(device-width: 440px) and (device-height: 956px)',
  '(device-width: 430px) and (device-height: 932px)',
  '(device-width: 428px) and (device-height: 926px)',
  '(device-width: 414px) and (device-height: 896px)',
  '(device-width: 402px) and (device-height: 874px)',
  '(device-width: 393px) and (device-height: 852px)',
  '(device-width: 390px) and (device-height: 844px)',
  '(device-width: 375px) and (device-height: 812px)',
  '(device-width: 375px) and (device-height: 667px)',
].map((geometry) => ({ url: SPLASH_IMAGE, media: `${geometry} and (orientation: portrait)` }));

/**
 * Static document metadata.
 *
 * This used to read the language cookie, which opted *every* route into dynamic
 * rendering and made the catalogue HTML uncacheable. The shell is Persian-first
 * and the client provider swaps chrome copy after hydration, so the document
 * metadata is Persian too.
 */
export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  keywords: [
    'خرید خودرو کیش',
    'فروش خودرو کیش',
    'خرید و فروش خودرو و قطعات کیش',
    'اجاره خودرو کیش',
    'رنت ماشین کیش',
    'car marketplace Kish',
    'buy car Kish',
  ],
  openGraph: {
    type: 'website',
    siteName: 'Ali Sales',
    url: absoluteUrl('/'),
    locale: 'fa_IR',
  },
  title: {
    default: 'Ali Sales | آگهی خرید و فروش خودرو در کیش',
    template: '%s | Ali Sales',
  },
  description:
    'بازار آگهی خودروهای نو و کارکرده در جزیره کیش و سراسر ایران؛ همراه با گزارش بازرسی معتبر کارگاه.',
  applicationName: 'Ali Sales',
  authors: [{ name: 'Mahsa Sadr', url: 'https://mivatech.ir' }],
  creator: 'Mahsa Sadr / Miva Tech',
  publisher: 'Miva Tech',
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    title: 'Ali Sales',
    statusBarStyle: 'black-translucent',
    startupImage: STARTUP_IMAGES,
  },
  formatDetection: { telephone: false },
  other: {
    // Official eNamad domain-verification tag (also served as a root file).
    enamad: '34868514',
    'mobile-web-app-capable': 'yes',
    'apple-mobile-web-app-capable': 'yes',
    'apple-mobile-web-app-status-bar-style': 'black-translucent',
    'apple-mobile-web-app-title': 'Ali Sales',
  },
  icons: {
    icon: [
      { url: '/icon.svg', type: 'image/svg+xml' },
      { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [
      { url: '/icons/apple-touch-icon.png', sizes: '180x180', type: 'image/png' },
    ],
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // Native controls and the mobile browser chrome follow the same dark switch
  // as the tokens instead of staying cream on a dark page.
  colorScheme: 'light dark',
  viewportFit: 'cover',
  // Installed app chrome and the browser tab both use the brand navy; the
  // page surface stays cream via the theme tokens.
  themeColor: '#111144',
};

/**
 * Shell: header, page content, footer, phone bottom bar.
 *
 * The body is a full-height flex column and `main` takes the leftover space,
 * so a short page (an empty favorites list, a 404, a form) still pins the
 * footer to the bottom of the viewport instead of leaving a gap under it.
 * `100dvh` (not `100vh`) keeps that floor at the *visible* height on phones,
 * so a page whose content is sized in dvh does not gain a toolbar-height
 * scrollbar behind a pinned composer.
 */
/**
 * Root shell.
 *
 * It must not read the session or the language cookie: either one opts every
 * route out of static rendering and makes the catalogue HTML uncacheable. The
 * AED rate is the one server read kept here — it is a file/env value with no
 * request scope, so static generation and revalidation can use it.
 *
 * Account state arrives after hydration (`Header` → `/api/auth/me`) and the
 * stored language is applied by `LocaleProvider`, so the document itself is
 * identical for every visitor and safe to cache at the edge.
 */
export default async function RootLayout({ children }: { children: ReactNode }) {
  const aedRate = await getAedRate();

  return (
    <html lang="fa" dir="rtl" suppressHydrationWarning>
      <head>
        {/* Photo sizing comes from the stylesheet's base layer, which already
            caps every image at its container. It must NOT be repeated as an
            inline <style>: unlayered rules outrank Tailwind's `@layer
            utilities`, so an inline `img{height:auto}` silently beat every
            height utility such as the brand logo's 48px slot. */}
        {/* Apply the stored theme before paint (no light flash). */}
        <script dangerouslySetInnerHTML={{ __html: themeBootstrapScript }} />
        {/* Apply a stored grid/list choice before paint: the catalog's default
            layout is CSS, so an explicit choice only has to land on <html>
            early enough that the first frame is already the right one. */}
        <script dangerouslySetInnerHTML={{ __html: catalogViewBootstrapScript }} />
        {/* The launch splash is pure HTML+CSS with its own inline style block,
            so it must not depend on the stylesheet arriving. It plays on every
            session launch: there is no stored "already seen" flag to skip it. */}
        <style dangerouslySetInnerHTML={{ __html: INITIAL_SPLASH_CSS }} />
      </head>
      <body className="flex min-h-dvh flex-col bg-page font-sans text-ink antialiased">
        {/* Frame-1 brand paint: server HTML + inline CSS, no sessionStorage
            skip. It plays on every session load and reveals the shell in 3s. */}
        <LaunchSplash />
        <LocaleProvider>
        <AppRuntime />
        {/* Field Web Vitals → /api/monitor; renders nothing. */}
        <WebVitalsReporter />
        <RateProvider rate={aedRate}>
          <PriceUnitProvider>
            <a
              href="#main-content"
              className="sr-only focus:not-sr-only focus:fixed focus:right-4 focus:top-4 focus:z-[100] focus:rounded-full focus:bg-card focus:px-4 focus:py-2 focus:text-sm focus:font-extrabold focus:text-ink focus:shadow-lg focus:outline focus:outline-2 focus:outline-offset-2 focus:outline-cta"
            >
              رفتن به محتوای اصلی
            </a>
            <Header />
            <main
              id="main-content"
              tabIndex={-1}
              className="mx-auto w-full max-w-[var(--content-max)] flex-1 px-4 pb-[var(--shell-bottom)] pt-[var(--shell-top)] focus:outline-none sm:px-6"
            >
              {children}
            </main>
            <AppFooter />
            <BottomNav />
            <BackToTop />
            <DeferredAssistant />
          </PriceUnitProvider>
        </RateProvider>
        </LocaleProvider>
      </body>
    </html>
  );
}
