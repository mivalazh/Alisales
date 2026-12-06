import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Best-effort work is deferred past the response.
 *
 * `afterResponse` is what keeps push fan-out off a message send: the task goes
 * to `after()` instead of being awaited, so the handler answers first. A task
 * that fails must stay quiet, and outside a request there is nothing to defer
 * to, so it runs detached rather than throwing at the caller.
 */

const mocks = vi.hoisted(() => ({ after: vi.fn() }));

vi.mock('next/server', () => ({ after: mocks.after }));

const { afterResponse } = await import('../apps/web/lib/after-response');

beforeEach(() => {
  mocks.after.mockReset();
});

describe('afterResponse', () => {
  it('hands the task to after() rather than running it on the request path', () => {
    const task = vi.fn(async () => undefined);

    afterResponse(task);

    expect(mocks.after).toHaveBeenCalledTimes(1);
    expect(task).not.toHaveBeenCalled();

    const deferred = (mocks.after.mock.calls[0] as [() => void])[0]!;
    deferred();
    expect(task).toHaveBeenCalledTimes(1);
  });

  it('runs the task detached when there is no request to defer to', () => {
    mocks.after.mockImplementation(() => {
      throw new Error('`after` was called outside a request scope');
    });
    const task = vi.fn(async () => undefined);

    afterResponse(task);

    expect(task).toHaveBeenCalledTimes(1);
  });

  it('swallows a failing task instead of leaving a rejection behind', async () => {
    mocks.after.mockImplementation((run: () => void) => run());
    const task = vi.fn(async () => {
      throw new Error('push service down');
    });

    expect(() => afterResponse(task)).not.toThrow();
    // Let the detached promise settle; an unhandled rejection would fail the suite.
    await Promise.resolve();
    await Promise.resolve();
  });
});
