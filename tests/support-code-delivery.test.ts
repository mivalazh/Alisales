import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  deliverTicketCode,
  ticketContactChannel,
} from '../apps/web/lib/support/delivery';
import { verifyTicketClaimToken } from '../apps/web/lib/support-store';

/**
 * The tracking code reaches a guest over the contact they typed.
 *
 * A guest ticket is only recoverable with its code, and this browser may not
 * be the one they come back on. The contact field decides the channel, and a
 * missing provider must never fail the ticket — the code is on screen anyway.
 */

const fetchMock = vi.fn();
const mocks = vi.hoisted(() => ({ recordMonitorEvents: vi.fn() }));

vi.mock('@/lib/monitoring/store', () => ({ recordMonitorEvents: mocks.recordMonitorEvents }));

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  mocks.recordMonitorEvents.mockReset();
  mocks.recordMonitorEvents.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('ticketContactChannel', () => {
  it('recognises an Iranian mobile, including +98 formatting', () => {
    expect(ticketContactChannel('09121234567')).toBe('sms');
    expect(ticketContactChannel('+98 912 123 4567')).toBe('sms');
    expect(ticketContactChannel('۰۹۱۲۱۲۳۴۵۶۷')).toBe('sms');
  });

  it('recognises an email address', () => {
    expect(ticketContactChannel('buyer@example.com')).toBe('email');
    expect(ticketContactChannel('  buyer@example.com ')).toBe('email');
  });

  it('does not guess at anything else', () => {
    expect(ticketContactChannel('12345')).toBeNull();
    expect(ticketContactChannel('not-an-email@')).toBeNull();
    expect(ticketContactChannel('')).toBeNull();
  });
});

describe('deliverTicketCode — email', () => {
  it('sends the code through Resend with a Persian subject and RTL body', async () => {
    vi.stubEnv('RESEND_API_KEY', 're_test_key');
    vi.stubEnv('EMAIL_FROM', 'Alisales <support@alisales.ir>');
    fetchMock.mockResolvedValue(new Response('{"id":"m1"}', { status: 200 }));

    const result = await deliverTicketCode('buyer@example.com', 'AS-1234ABCD');

    expect(result).toEqual({ channel: 'email', delivered: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.resend.com/emails');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer re_test_key');
    const body = JSON.parse(String(init.body)) as {
      to: string[];
      from: string;
      subject: string;
      html: string;
      text: string;
    };
    expect(body.to).toEqual(['buyer@example.com']);
    expect(body.from).toBe('Alisales <support@alisales.ir>');
    expect(body.subject).toContain('کد پیگیری');
    expect(body.text).toContain('AS-1234ABCD');
    expect(body.html).toContain('AS-1234ABCD');
    expect(body.html).toContain('dir="rtl"');
  });

  it('includes the signed claim link in the HTML and text', async () => {
    vi.stubEnv('RESEND_API_KEY', 're_test_key');
    fetchMock.mockResolvedValue(new Response('{"id":"m1"}', { status: 200 }));

    const result = await deliverTicketCode('buyer@example.com', 'AS-1234ABCD', 'ticket-1');

    expect(result).toEqual({ channel: 'email', delivered: true });
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as { html: string; text: string };
    const link = body.html.match(/href="([^"]*\/support\?claim=([^"]+))"/);
    expect(link).not.toBeNull();
    const url = new URL(link![1]!);
    expect(url.pathname).toBe('/support');
    expect(await verifyTicketClaimToken(url.searchParams.get('claim'))).toEqual({
      ticketId: 'ticket-1',
    });
    expect(body.text).toContain(url.href);
  });

  it('reports a provider refusal without throwing', async () => {
    vi.stubEnv('RESEND_API_KEY', 're_test_key');
    fetchMock.mockResolvedValue(new Response('{"message":"nope"}', { status: 422 }));

    await expect(deliverTicketCode('buyer@example.com', 'AS-1234ABCD')).resolves.toEqual({
      channel: 'email',
      delivered: false,
      reason: 'provider_error',
    });
    expect(mocks.recordMonitorEvents).toHaveBeenCalledTimes(1);
    const [events] = mocks.recordMonitorEvents.mock.calls[0] as [Array<Record<string, unknown>>];
    expect(events[0]).toMatchObject({
      kind: 'error',
      route: '/api/support',
      source: 'server',
    });
    const message = String(events[0]?.message);
    expect(message).toContain('email');
    expect(message).toContain('provider_error');
    expect(message).not.toContain('buyer@example.com');
    expect(message).not.toContain('AS-1234ABCD');
  });

  it('counts a failure when no provider is configured', async () => {
    await expect(deliverTicketCode('09121234567', 'AS-1234ABCD')).resolves.toEqual({
      channel: 'sms',
      delivered: false,
      reason: 'not_configured',
    });
    const [events] = mocks.recordMonitorEvents.mock.calls[0] as [Array<Record<string, unknown>>];
    expect(String(events[0]?.message)).toContain('sms: not_configured');
  });

  it('does not call the provider when no key is configured', async () => {
    await expect(deliverTicketCode('buyer@example.com', 'AS-1234ABCD')).resolves.toEqual({
      channel: 'email',
      delivered: false,
      reason: 'not_configured',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('deliverTicketCode — SMS', () => {
  it('uses the support template and the normalized phone', async () => {
    vi.stubEnv('SMS_IR_API_KEY', 'sms-key');
    vi.stubEnv('SMS_IR_TEMPLATE_ID', '100001');
    vi.stubEnv('SMS_IR_SUPPORT_TEMPLATE_ID', '200002');
    fetchMock.mockResolvedValue(
      new Response('{"status":1,"data":{"messageId":42}}', { status: 200 }),
    );

    const result = await deliverTicketCode('+98 912 123 4567', 'AS-1234ABCD');

    expect(result).toEqual({ channel: 'sms', delivered: true });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.sms.ir/v1/send/verify');
    const body = JSON.parse(String(init.body)) as {
      mobile: string;
      templateId: number;
      parameters: Array<{ name: string; value: string }>;
    };
    expect(body.mobile).toBe('09121234567');
    expect(body.templateId).toBe(200002);
    expect(body.parameters).toContainEqual({ name: 'CODE', value: 'AS-1234ABCD' });
  });

  it('stays quiet when only the login template is configured', async () => {
    vi.stubEnv('SMS_IR_API_KEY', 'sms-key');
    vi.stubEnv('SMS_IR_TEMPLATE_ID', '100001');

    await expect(deliverTicketCode('09121234567', 'AS-1234ABCD')).resolves.toEqual({
      channel: 'sms',
      delivered: false,
      reason: 'not_configured',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('deliverTicketCode — unrecognised contact', () => {
  it('sends nothing, reports no channel, and counts the failed delivery', async () => {
    await expect(deliverTicketCode('AS-1234', 'AS-1234ABCD')).resolves.toEqual({
      channel: null,
      delivered: false,
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.recordMonitorEvents).toHaveBeenCalledTimes(1);
    const [events] = mocks.recordMonitorEvents.mock.calls[0] as [Array<Record<string, unknown>>];
    expect(String(events[0]?.message)).toContain('unknown: unrecognised_contact');
  });
});
