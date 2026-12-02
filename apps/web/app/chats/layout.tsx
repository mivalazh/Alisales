import type { ReactNode } from 'react';

/**
 * Chat screens inherit the same page surface as saved listings and the
 * catalogue. The old white override made the inbox look like a separate
 * product; keeping one surface lets the shared empty state sit on the exact
 * same canvas on /chats and /favorites. Its floor is the space the shell
 * actually leaves under the fixed header, so an open thread sized to that
 * space never adds a page scrollbar.
 */
export default function ChatsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-[calc(100dvh-var(--shell-top)-var(--shell-bottom))] bg-[#F4F1EC] dark:bg-[#0B0D1E]">
      {children}
    </div>
  );
}
