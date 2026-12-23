'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Icon } from './Icon';
import { useI18n } from '@/lib/i18n';
import { scrollBehavior } from '@/lib/motion';

const SCROLL_RATIO = 1;

export function BackToTop() {
  const { t } = useI18n();
  const pathname = usePathname();
  const [visible, setVisible] = useState(false);

  const hidden = pathname === '/new' || pathname?.startsWith('/edit/');

  useEffect(() => {
    if (hidden) return;
    const update = () => {
      setVisible(window.scrollY > window.innerHeight * SCROLL_RATIO);
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [hidden]);

  if (hidden) return null;

  return (
    <button
      type="button"
      onClick={() => window.scrollTo({ top: 0, behavior: scrollBehavior() })}
      aria-label={t('بازگشت به بالا', 'Back to top')}
      title={t('بازگشت به بالا', 'Back to top')}
      aria-hidden={!visible}
      tabIndex={visible ? 0 : -1}
      style={{
        position: 'fixed',
        bottom: '2rem',
        left: '1.5rem',
        zIndex: 40,
        width: '44px',
        height: '44px',
        minWidth: '44px',
        pointerEvents: visible ? 'auto' : 'none',
        opacity: visible ? 1 : 0,
        transform: visible ? 'translateY(0)' : 'translateY(0.75rem)',
      }}
      className="hidden h-11 w-11 items-center justify-center rounded-full border border-slate-200/80 bg-white/95 text-[#F98513] shadow-lg backdrop-blur-md transition-all duration-300 ease-out hover:scale-105 dark:border-white/15 dark:bg-[#161A38]/95 sm:inline-flex"
    >
      <Icon name="chevronDown" size={20} className="rotate-180" />
    </button>
  );
}
