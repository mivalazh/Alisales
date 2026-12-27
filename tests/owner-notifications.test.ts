import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ownerNotificationSummary,
  sendOwnerNotification,
  type OwnerNotification,
} from '../apps/web/lib/owner-notify';

const sms = vi.hoisted(() => ({ sendOwnerSms: vi.fn() }));

vi.mock('@/lib/auth/sms', () => ({ sendOwnerSms: sms.sendOwnerSms }));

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
  listingTitle: 'لندکروزر 2022',
  note: 'کارشناسی شاسی و بدنه',
};

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  sms.sendOwnerSms.mockReset();
  sms.sendOwnerSms.mockResolvedValue({ delivered: true });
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

  it('summarises an inspection booking with date, time and vehicle', () => {
    const summary = ownerNotificationSummary(booking);
    expect(summary.subject).toContain('Land Cruiser VXR');
    expect(summary.text).toContain('2026-12-29');
    expect(summary.text).toContain('10:30');
    expect(summary.text).toContain('کارشناسی شاسی و بدنه');
  });
});

describe('sendOwnerNotification', () => {
  it('does nothing when no owner channel is configured', async () => {
    await expect(sendOwnerNotification(ticket)).resolves.toEqual({ email: false, sms: false });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(sms.sendOwnerSms).not.toHaveBeenCalled();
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
    expect(body.text).toContain('مهدی رضایی');
  });

  it('sends an optional SMS when the owner phone is configured', async () => {
    vi.stubEnv('OWNER_NOTIFICATION_PHONE', '+98 912 000 0000');

    await expect(sendOwnerNotification(ticket)).resolves.toEqual({ email: false, sms: true });

    expect(sms.sendOwnerSms).toHaveBeenCalledTimes(1);
    expect(sms.sendOwnerSms.mock.calls[0]?.[0]).toBe('09120000000');
    expect(String(sms.sendOwnerSms.mock.calls[0]?.[1])).toContain('ticket-1');
  });

  it('never throws when email or SMS providers fail', async () => {
    vi.stubEnv('OWNER_NOTIFICATION_EMAIL', 'owner@alisales.ir');
    vi.stubEnv('RESEND_API_KEY', 're_owner_key');
    vi.stubEnv('OWNER_NOTIFICATION_PHONE', '09120000000');
    fetchMock.mockRejectedValue(new Error('network down'));
    sms.sendOwnerSms.mockRejectedValue(new Error('sms down'));

    await expect(sendOwnerNotification(ticket)).resolves.toEqual({ email: false, sms: false });
  });
});
