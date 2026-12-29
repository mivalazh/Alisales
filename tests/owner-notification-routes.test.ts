import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Route-level checks for owner notification queuing.
 *
 * Both write routes must hand the alert to `afterResponse` with summary fields
 * only, and answer 201 before any provider runs. With no email/SMS settings,
 * the queued task must do nothing and still leave the 201 response intact.
 */

const mocks = vi.hoisted(() => {
  const tasks: Array<() => Promise<unknown>> = [];
  return {
    tasks,
    afterResponse: vi.fn((task: () => Promise<unknown>) => {
      tasks.push(task);
    }),
    getSession: vi.fn(),
    createSupportRequest: vi.fn(),
    addInspection: vi.fn(),
    recordBookingConfirmationFailure: vi.fn(),
  };
});

vi.mock('@/lib/after-response', () => ({ afterResponse: mocks.afterResponse }));
vi.mock('@/lib/auth/session', () => ({ getSession: mocks.getSession }));
vi.mock('@/lib/support-store', () => ({
  createSupportRequest: mocks.createSupportRequest,
  findSupportById: vi.fn(),
  listSupportMessages: vi.fn(async () => []),
  listUserTickets: vi.fn(async () => []),
  ticketBelongsTo: vi.fn(() => false),
  claimSupportRequest: vi.fn(),
}));
vi.mock('@/lib/data/platform-store', () => ({ addInspection: mocks.addInspection }));
vi.mock('@/lib/booking-confirmation-failures', () => ({
  recordBookingConfirmationFailure: mocks.recordBookingConfirmationFailure,
}));

const { POST: createTicket } = await import('../apps/web/app/api/support/route');
const { POST: createBooking } = await import('../apps/web/app/api/inspections/route');

const fetchMock = vi.fn();
let ip = 1;

function ticketRequest(): Request {
  return new Request('https://example.test/api/support', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-forwarded-for': `203.0.113.${ip++}`,
    },
    body: JSON.stringify({
      topic: 'technical',
      subject: 'مشکل ثبت آگهی',
      name: 'سارا محمدی',
      contact: '09121234567',
      message: 'هنگام ثبت آگهی خطا می‌گیرم.',
    }),
  });
}

function bookingRequest(): Request {
  return new Request('https://example.test/api/inspections', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'مهدی رضایی',
      phone: '09120000000',
      date: '2026-12-29',
      time: '10:30',
      vehicle: 'Land Cruiser VXR',
      listingSlug: 'secret-listing-slug-xyz',
      listingTitle: 'لندکروزر 2022',
      note: 'بررسی شاسی و بدنه',
    }),
  });
}

beforeEach(() => {
  mocks.tasks.length = 0;
  mocks.afterResponse.mockClear();
  mocks.getSession.mockReset();
  mocks.createSupportRequest.mockReset();
  mocks.addInspection.mockReset();
  mocks.recordBookingConfirmationFailure.mockReset();
  mocks.recordBookingConfirmationFailure.mockResolvedValue(undefined);
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);

  mocks.getSession.mockResolvedValue({ sub: 'user-a' });
  mocks.createSupportRequest.mockResolvedValue({
    id: 'ticket-1',
    code: 'AS-1234ABCD',
    status: 'open',
    reply: null,
    topic: 'technical',
    subject: 'مشکل ثبت آگهی',
    name: 'سارا محمدی',
    contact: '09121234567',
    message: 'هنگام ثبت آگهی خطا می‌گیرم.',
    userId: 'user-a',
    attachmentUrl: 'https://cdn.example/private-attachment.webp',
  });
  mocks.addInspection.mockResolvedValue({
    id: 'booking-1',
    name: 'مهدی رضایی',
    phone: '09120000000',
    date: '2026-12-29',
    time: '10:30',
    vehicle: 'Land Cruiser VXR',
    listingSlug: 'secret-listing-slug-xyz',
    listingTitle: 'لندکروزر 2022',
    note: 'بررسی شاسی و بدنه',
    referenceCode: 'INS-AB12-CD34',
    createdAt: '2026-12-27T10:00:00.000Z',
    status: 'pending',
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function stubOwnerEmail(): void {
  vi.stubEnv('OWNER_NOTIFICATION_EMAIL', 'owner@alisales.ir');
  vi.stubEnv('RESEND_API_KEY', 're_owner_key');
  fetchMock.mockResolvedValue(new Response('{"id":"mail-1"}', { status: 200 }));
}

function sentEmail(): { to: string[]; text: string } {
  const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
  return JSON.parse(String(init.body)) as { to: string[]; text: string };
}

describe('owner notification route wiring', () => {
  it('POST /api/support queues a summary-only ticket alert and answers before it runs', async () => {
    stubOwnerEmail();

    const response = await createTicket(ticketRequest());

    expect(response.status).toBe(201);
    expect(mocks.createSupportRequest).toHaveBeenCalledTimes(1);
    expect(mocks.tasks).toHaveLength(1);
    expect(mocks.createSupportRequest.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.afterResponse.mock.invocationCallOrder[0]!,
    );
    expect(fetchMock).not.toHaveBeenCalled();

    await mocks.tasks[0]!();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const email = sentEmail();
    expect(email.to).toEqual(['owner@alisales.ir']);
    expect(email.text).toContain('ticket-1');
    expect(email.text).toContain('مشکل ثبت آگهی');
    expect(email.text).toContain('سارا محمدی');
    expect(email.text).toContain('09121234567');
    expect(email.text).toContain('هنگام ثبت آگهی خطا می‌گیرم.');
    expect(email.text).not.toContain('private-attachment');
  });

  it('POST /api/inspections returns the booking reference and queues owner and customer confirmations', async () => {
    stubOwnerEmail();
    vi.stubEnv('SMS_API_KEY', 'sms-key');
    vi.stubEnv('SMS_SENDER', '1000');
    vi.stubEnv('SMS_API_URL', 'https://sms.example/send');

    const response = await createBooking(bookingRequest());

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({
      ok: true,
      id: 'booking-1',
      referenceCode: 'INS-AB12-CD34',
      workshop: 'تعمیرگاه شمس‌اله، کیش',
      status: 'pending',
    });
    expect(mocks.addInspection).toHaveBeenCalledTimes(1);
    expect(mocks.tasks).toHaveLength(2);
    expect(mocks.addInspection.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.afterResponse.mock.invocationCallOrder[0]!,
    );
    expect(fetchMock).not.toHaveBeenCalled();

    await mocks.tasks[0]!();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const email = sentEmail();
    expect(email.to).toEqual(['owner@alisales.ir']);
    expect(email.text).toContain('booking-1');
    expect(email.text).toContain('مهدی رضایی');
    expect(email.text).toContain('09120000000');
    expect(email.text).toContain('2026-12-29');
    expect(email.text).toContain('10:30');
    expect(email.text).toContain('INS-AB12-CD34');
    expect(email.text).toContain('Land Cruiser VXR');
    expect(email.text).toContain('لندکروزر 2022');
    expect(email.text).toContain('بررسی شاسی و بدنه');
    expect(email.text).not.toContain('secret-listing-slug-xyz');

    await mocks.tasks[1]!();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [smsUrl, smsInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(smsUrl).toBe('https://sms.example/send');
    const sms = JSON.parse(String(smsInit.body)) as { to: string; text: string };
    expect(sms.to).toBe('09120000000');
    expect(sms.text).toContain('2026-12-29');
    expect(sms.text).toContain('10:30');
    expect(sms.text).toContain('تعمیرگاه شمس‌اله، کیش');
    expect(sms.text).toContain('INS-AB12-CD34');
    expect(sms.text).toContain('حاضر شوید');
    expect(mocks.recordBookingConfirmationFailure).not.toHaveBeenCalled();
  });

  it('queues booking confirmations and returns 201 when email and SMS are unconfigured', async () => {
    vi.stubEnv('OWNER_NOTIFICATION_EMAIL', '');
    vi.stubEnv('OWNER_NOTIFICATION_PHONE', '');
    vi.stubEnv('RESEND_API_KEY', '');
    vi.stubEnv('SMS_IR_API_KEY', '');
    vi.stubEnv('SMS_API_KEY', '');
    vi.stubEnv('SMS_SENDER', '');
    vi.stubEnv('SMS_API_URL', '');

    const ticketResponse = await createTicket(ticketRequest());
    const bookingResponse = await createBooking(bookingRequest());

    expect(ticketResponse.status).toBe(201);
    expect(bookingResponse.status).toBe(201);
    expect(mocks.tasks).toHaveLength(3);

    await expect(mocks.tasks[0]!()).resolves.toEqual({ email: false, sms: false });
    await expect(mocks.tasks[1]!()).resolves.toEqual({ email: false, sms: false });
    await expect(mocks.tasks[2]!()).resolves.toEqual({
      delivered: false,
      reason: 'not_configured',
    });
    expect(mocks.recordBookingConfirmationFailure).toHaveBeenCalledWith(
      expect.objectContaining({
        bookingId: 'booking-1',
        phone: '09120000000',
        reason: 'not_configured',
      }),
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
