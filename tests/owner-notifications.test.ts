import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ownerAlertChannelConfigured,
  ownerNotificationSummary,
  sendOwnerAlertChannel,
  sendOwnerNotification,
  type OwnerNotification,
} from '../apps/web/lib/owner-notify';

const sms = vi.hoisted(() => ({ sendOwnerSms: vi.fn(), ownerSmsConfigured: vi.fn() }));
const store = vi.hoisted(() => ({ recordOwnerAlertFailure: vi.fn() }));

vi.mock('@/lib/auth/sms', () => ({
  sendOwnerSms: sms.sendOwnerSms,
  ownerSmsConfigured: sms.ownerSmsConfigured,
}));
vi.mock('@/lib/owner-alert-store', () => ({
  recordOwnerAlertFailure: store.recordOwnerAlertFailure,
}));

const fetchMock = vi.fn();

const ticket: OwnerNotification = {
  kind: 'ticket',
  id: 'ticket-1',
  subject: 'مشکل ثبت آگهی',
  topic: 'technical',
  name: 'سارا محمدی',
  contact: '09121234567',
  message: 'سلام، هنگام ثبت آگهی خطا می‌گیرم. '.repeat(30),
};

const booking: OwnerNotification = {
  kind: 'booking',
  id: 'booking-1',
  name: 'مهدی رضایی',
  phone: '09120000000',
  date: '2026-12-29',
  time: '10:30',
  vehicle: 'Land Cruiser VXR',
  referenceCode: 'INS-AB12-CD34',
  listingTitle: 'لندکروزر 2022',
  note: 'کارشناسی شاسی و بدنه',
};

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  sms.sendOwnerSms.mockReset();
  sms.sendOwnerSms.mockResolvedValue({ delivered: true });
  sms.ownerSmsConfigured.mockReset();
  sms.ownerSmsConfigured.mockReturnValue(true);
  store.recordOwnerAlertFailure.mockReset();
  store.recordOwnerAlertFailure.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('owner notification summary', () => {
  it('keeps only summary fields and truncates a long ticket message', () => {
    const summary = ownerNotificationSummary(ticket);
    expect(summary.subject).toContain('تیکت جدید پشتیبانی');
    expect(summary.text).toContain('ticket-1');
    expect(summary.text).toContain('سارا محمدی');
    expect(summary.text).toContain('09121234567');
    expect(summary.lines.find((line) => line.startsWith('خلاصه پیام:'))?.length).toBeLessThan(320);
  });

  it('summarises an inspection booking with date, time, vehicle and reference code', () => {
    const summary = ownerNotificationSummary(booking);
    expect(summary.subject).toContain('Land Cruiser VXR');
    expect(summary.text).toContain('2026-12-29');
    expect(summary.text).toContain('10:30');
    expect(summary.text).toContain('INS-AB12-CD34');
    expect(summary.text).toContain('کارشناسی شاسی و بدنه');
  });
});

describe('ownerAlertChannelConfigured', () => {
  it('requires both the owner email address and the Resend key', () => {
    expect(ownerAlertChannelConfigured('email')).toBe(false);

    vi.stubEnv('OWNER_NOTIFICATION_EMAIL', 'owner@alisales.ir');
    expect(ownerAlertChannelConfigured('email')).toBe(false);

    vi.stubEnv('RESEND_API_KEY', 're_owner_key');
    expect(ownerAlertChannelConfigured('email')).toBe(true);
  });

  it('requires a valid owner phone and a configured SMS provider', () => {
    vi.stubEnv('OWNER_NOTIFICATION_PHONE', 'not-a-phone');
    expect(ownerAlertChannelConfigured('sms')).toBe(false);

    vi.stubEnv('OWNER_NOTIFICATION_PHONE', '+98 912 000 0000');
    sms.ownerSmsConfigured.mockReturnValue(false);
    expect(ownerAlertChannelConfigured('sms')).toBe(false);

    sms.ownerSmsConfigured.mockReturnValue(true);
    expect(ownerAlertChannelConfigured('sms')).toBe(true);
  });
});

describe('sendOwnerNotification', () => {
  it('does nothing when no owner channel is configured', async () => {
    await expect(sendOwnerNotification(ticket)).resolves.toEqual({ email: false, sms: false });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(sms.sendOwnerSms).not.toHaveBeenCalled();
    expect(store.recordOwnerAlertFailure).not.toHaveBeenCalled();
  });

  it('emails the owner through Resend when configured', async () => {
    vi.stubEnv('OWNER_NOTIFICATION_EMAIL', 'owner@alisales.ir');
    vi.stubEnv('RESEND_API_KEY', 're_owner_key');
    vi.stubEnv('EMAIL_FROM', 'Alisales <support@alisales.ir>');
    fetchMock.mockResolvedValue(new Response('{"id":"mail-1"}', { status: 200 }));

    await expect(sendOwnerNotification(booking)).resolves.toEqual({ email: true, sms: false });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.resend.com/emails');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer re_owner_key');
    const body = JSON.parse(String(init.body)) as {
      to: string[];
      from: string;
      subject: string;
      html: string;
      text: string;
    };
    expect(body.to).toEqual(['owner@alisales.ir']);
    expect(body.from).toBe('Alisales <support@alisales.ir>');
    expect(body.html).toContain('dir="rtl"');
    expect(body.text).toContain('booking-1');
    expect(body.text).toContain('INS-AB12-CD34');
    expect(body.text).toContain('مهدی رضایی');
    expect(store.recordOwnerAlertFailure).not.toHaveBeenCalled();
  });

  it('sends an optional SMS when the owner phone is configured', async () => {
    vi.stubEnv('OWNER_NOTIFICATION_PHONE', '+98 912 000 0000');

    await expect(sendOwnerNotification(ticket)).resolves.toEqual({ email: false, sms: true });

    expect(sms.sendOwnerSms).toHaveBeenCalledTimes(1);
    expect(sms.sendOwnerSms.mock.calls[0]?.[0]).toBe('09120000000');
    expect(String(sms.sendOwnerSms.mock.calls[0]?.[1])).toContain('ticket-1');
    expect(store.recordOwnerAlertFailure).not.toHaveBeenCalled();
  });

  it('never throws when email or SMS providers fail', async () => {
    vi.stubEnv('OWNER_NOTIFICATION_EMAIL', 'owner@alisales.ir');
    vi.stubEnv('RESEND_API_KEY', 're_owner_key');
    vi.stubEnv('OWNER_NOTIFICATION_PHONE', '09120000000');
    fetchMock.mockRejectedValue(new Error('network down'));
    sms.sendOwnerSms.mockRejectedValue(new Error('sms down'));

    await expect(sendOwnerNotification(ticket)).resolves.toEqual({ email: false, sms: false });
    expect(store.recordOwnerAlertFailure).toHaveBeenCalledTimes(2);
    expect(store.recordOwnerAlertFailure).toHaveBeenCalledWith(
      expect.objectContaining({ notification: ticket, channel: 'email', reason: 'provider_error' }),
    );
    expect(store.recordOwnerAlertFailure).toHaveBeenCalledWith(
      expect.objectContaining({ notification: ticket, channel: 'sms', reason: 'provider_error' }),
    );
  });

  it('records configured channels that fail before reaching the provider', async () => {
    vi.stubEnv('OWNER_NOTIFICATION_EMAIL', 'owner@alisales.ir');
    vi.stubEnv('RESEND_API_KEY', '');
    vi.stubEnv('OWNER_NOTIFICATION_PHONE', 'not-a-phone');

    await expect(sendOwnerNotification(ticket)).resolves.toEqual({ email: false, sms: false });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(sms.sendOwnerSms).not.toHaveBeenCalled();
    expect(store.recordOwnerAlertFailure).toHaveBeenCalledWith(
      expect.objectContaining({ channel: 'email', reason: 'not_configured' }),
    );
    expect(store.recordOwnerAlertFailure).toHaveBeenCalledWith(
      expect.objectContaining({ channel: 'sms', reason: 'invalid_recipient' }),
    );
  });

  it('keeps the SMS reason returned by the provider in the stored failure', async () => {
    vi.stubEnv('OWNER_NOTIFICATION_PHONE', '09120000000');
    sms.sendOwnerSms.mockResolvedValue({ delivered: false, reason: 'sandbox' });

    await expect(sendOwnerNotification(ticket)).resolves.toEqual({ email: false, sms: false });
    expect(store.recordOwnerAlertFailure).toHaveBeenCalledWith(
      expect.objectContaining({ channel: 'sms', reason: 'sandbox' }),
    );
  });
});

describe('sendOwnerAlertChannel', () => {
  it('retries only the requested channel and does not record another failure', async () => {
    vi.stubEnv('OWNER_NOTIFICATION_EMAIL', 'owner@alisales.ir');
    vi.stubEnv('RESEND_API_KEY', 're_owner_key');
    vi.stubEnv('OWNER_NOTIFICATION_PHONE', '09120000000');

    await expect(sendOwnerAlertChannel(ticket, 'sms')).resolves.toEqual({ delivered: true });
    expect(sms.sendOwnerSms).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(store.recordOwnerAlertFailure).not.toHaveBeenCalled();
  });

  it('reports a missing server configuration as not_configured', async () => {
    vi.stubEnv('OWNER_NOTIFICATION_EMAIL', '');
    vi.stubEnv('OWNER_NOTIFICATION_PHONE', '');

    await expect(sendOwnerAlertChannel(ticket, 'email')).resolves.toEqual({
      delivered: false,
      reason: 'not_configured',
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(store.recordOwnerAlertFailure).not.toHaveBeenCalled();
  });
});
