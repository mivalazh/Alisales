import { after } from 'next/server';

/**
 * Run a best-effort task once the response is on its way.
 *
 * Push fan-out is the slowest part of a send: one encrypted POST per device,
 * each with its own timeout. `after` keeps it off the handler's clock, so a
 * message is stored and answered before the notification is even attempted,
 * and a push failure can never turn into a send error.
 *
 * Outside a request there is nothing to defer (unit tests, scripts), so the
 * task runs detached instead of failing the caller.
 */
export function afterResponse(task: () => Promise<unknown>): void {
  const run = () => {
    void task().catch(() => undefined);
  };
  try {
    after(run);
  } catch {
    run();
  }
}
