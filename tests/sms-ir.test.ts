import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ownerSmsConfigured,
  sendBookingConfirmationSms,
  sendOtpSms,
  sendSavedSearchSms,
  smsConfigured,
  smsReadiness,
} from '../apps/web/lib/auth/sms';

const ENV_KEYS = [
  'SMS_IR_API_KEY',
  'SMS_IR_TEMPLATE_ID',
  'SMS_IR_SAVED_SEARCH_TEMPLATE_ID',
  'SMS_IR_SAVED_SEARCH_PRICE_TEMPLATE_ID',
  'SMS_IR_BOOKING_TEMPLATE_ID',
  'SMS_IR_OWNER_TEMPLATE_ID',
  'SMS_API_KEY',
  'SMS_SENDER',
  'SMS_API_URL',
  'NEXT_PUBLIC_SITE_URL',
] as const;

const saved = new Map<string, string | undefined>();
const fetchMock = vi.fn();

beforeEach(() => {
  for (const key of ENV_KEYS) {
    saved.set(key, process.env[key]);
    delete process.env[key];
  }
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = saved.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  saved.clear();
  vi.unstubAllGlobals();
});

describe('SMS.ir fast verification', () => {
  it('requires SMS_IR_TEMPLATE_ID instead of silently using 100000', async () => {
    process.env.SMS_IR_API_KEY = 'sms-ir-key';

    expect(smsConfigured()).toBe(false);
    expect(smsReadiness()).toMatchObject({
      configured: false,
      provider: 'sms_ir',
      missing: ['SMS_IR_TEMPLATE_ID'],
      templateIdConfigured: false,
    });

    await expect(sendOtpSms('09120000001', '123456')).resolves.toEqual({
      delivered: false,
      reason: 'not_configured',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('posts the verification template with both code parameter names', async () => {
    process.env.SMS_IR_API_KEY = 'sms-ir-key';
    process.env.SMS_IR_TEMPLATE_ID = '100000';
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ status: 1, data: { messageId: 42 } }), {
        status: 200,
      }),
    );

    const result = await sendOtpSms('09120000001', '123456');

    expect(result).toEqual({ delivered: true });
    expect(smsConfigured()).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.sms.ir/v1/send/verify');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({
      'Content-Type': 'application/json',
      Accept: 'text/plain',
      'x-api-key': 'sms-ir-key',
    });
    expect(JSON.parse(String(init.body))).toEqual({
      mobile: '09120000001',
      templateId: 100000,
      parameters: [
        { name: 'CODE', value: '123456' },
        { name: 'code', value: '123456' },
      ],
    });
  });

  it('uses a configured template id', async () => {
    process.env.SMS_IR_API_KEY = 'sms-ir-key';
    process.env.SMS_IR_TEMPLATE_ID = '987654';
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ status: 1, data: { messageId: 7 } }), {
        status: 200,
      }),
    );

    await sendOtpSms('09120000001', '654321');

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body)).templateId).toBe(987654);
  });

  it('reports an unverified/sandbox account so the route can fall back', async () => {
    process.env.SMS_IR_API_KEY = 'sms-ir-key';
    process.env.SMS_IR_TEMPLATE_ID = '987654';
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({ status: 0, message: 'حساب کاربری شما تایید نشده است' }),
        { status: 400 },
      ),
    );

    const result = await sendOtpSms('09120000001', '123456');

    expect(result).toEqual({ delivered: false, reason: 'sandbox' });
  });

  it('treats a bare legacy SMS_API_KEY as an SMS.ir key and requires a template', async () => {
    process.env.SMS_API_KEY = 'legacy-key';

    expect(smsReadiness()).toMatchObject({
      configured: false,
      provider: 'sms_ir',
      missing: ['SMS_IR_TEMPLATE_ID'],
    });

    process.env.SMS_IR_TEMPLATE_ID = '100000';
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ status: 1, data: { messageId: 9 } }), {
        status: 200,
      }),
    );

    const result = await sendOtpSms('09120000001', '123456');

    expect(result).toEqual({ delivered: true });
    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://api.sms.ir/v1/send/verify');
  });

  it('keeps the generic Kavenegar-style adapter when a generic URL is set', async () => {
    process.env.SMS_API_KEY = 'generic-key';
    process.env.SMS_SENDER = '1000';
    process.env.SMS_API_URL = 'https://sms.example/send';
    fetchMock.mockResolvedValue(new Response('ok', { status: 200 }));

    const result = await sendOtpSms('09120000001', '123456');

    expect(result).toEqual({ delivered: true });
    expect(smsReadiness()).toMatchObject({
      configured: true,
      provider: 'generic',
      missing: [],
    });
    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://sms.example/send');
  });

  it('names both missing generic variables when only one is supplied', () => {
    process.env.SMS_API_KEY = 'generic-key';
    process.env.SMS_API_URL = 'https://sms.example/send';

    expect(smsConfigured()).toBe(false);
    expect(smsReadiness()).toMatchObject({
      configured: false,
      provider: 'generic',
      missing: ['SMS_SENDER'],
    });
  });
});

describe('saved-search alert SMS', () => {
  it('uses its approved SMS.ir template with search, title and link', async () => {
    process.env.SMS_IR_API_KEY = 'sms-ir-key';
    process.env.SMS_IR_TEMPLATE_ID = '100001';
    process.env.SMS_IR_SAVED_SEARCH_TEMPLATE_ID = '300003';
    process.env.NEXT_PUBLIC_SITE_URL = 'https://alisales.ir/';
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ status: 1, data: { messageId: 51 } }), { status: 200 }),
    );

    await expect(
      sendSavedSearchSms('09120000001', {
        searchName: 'Land Cruiser',
        listingTitle: 'Land Cruiser VXR',
        slug: 'car-abc',
      }),
    ).resolves.toEqual({ delivered: true });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({
      mobile: '09120000001',
      templateId: 300003,
      parameters: [
        { name: 'SEARCH', value: 'Land Cruiser' },
        { name: 'TITLE', value: 'Land Cruiser VXR' },
        { name: 'LINK', value: 'https://alisales.ir/listing/car-abc' },
      ],
    });
  });

  it('uses the price-drop template with both prices', async () => {
    process.env.SMS_IR_API_KEY = 'sms-ir-key';
    process.env.SMS_IR_TEMPLATE_ID = '100001';
    process.env.SMS_IR_SAVED_SEARCH_TEMPLATE_ID = '300003';
    process.env.SMS_IR_SAVED_SEARCH_PRICE_TEMPLATE_ID = '300004';
    process.env.NEXT_PUBLIC_SITE_URL = 'https://alisales.ir';
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ status: 1, data: { messageId: 52 } }), { status: 200 }),
    );

    await expect(
      sendSavedSearchSms('09120000001', {
        searchName: 'Land Cruiser',
        listingTitle: 'Land Cruiser VXR',
        slug: 'car-abc',
        priceDrop: { previousPriceIRR: 1_500_000_000, priceIRR: 1_300_000_000 },
      }),
    ).resolves.toEqual({ delivered: true });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({
      mobile: '09120000001',
      templateId: 300004,
      parameters: [
        { name: 'SEARCH', value: 'Land Cruiser' },
        { name: 'TITLE', value: 'Land Cruiser VXR' },
        { name: 'PREVIOUS', value: '150,000,000' },
        { name: 'PRICE', value: '130,000,000' },
        { name: 'LINK', value: 'https://alisales.ir/listing/car-abc' },
      ],
    });
  });

  it('does not reuse the login template when the alert template is missing', async () => {
    process.env.SMS_IR_API_KEY = 'sms-ir-key';
    process.env.SMS_IR_TEMPLATE_ID = '100001';

    await expect(
      sendSavedSearchSms('09120000001', {
        searchName: 'Land Cruiser',
        listingTitle: 'Land Cruiser VXR',
        slug: 'car-abc',
      }),
    ).resolves.toEqual({ delivered: false, reason: 'not_configured' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends the full alert text through a generic gateway', async () => {
    process.env.SMS_API_KEY = 'generic-key';
    process.env.SMS_SENDER = '1000';
    process.env.SMS_API_URL = 'https://sms.example/send';
    process.env.NEXT_PUBLIC_SITE_URL = 'https://alisales.ir';
    fetchMock.mockResolvedValue(new Response('ok', { status: 200 }));

    await expect(
      sendSavedSearchSms('09120000001', {
        searchName: 'Land Cruiser',
        listingTitle: 'Land Cruiser VXR',
        slug: 'car-abc',
      }),
    ).resolves.toEqual({ delivered: true });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body)).text).toContain('Land Cruiser');
    expect(JSON.parse(String(init.body)).text).toContain('https://alisales.ir/listing/car-abc');
  });
});


describe('owner alert SMS readiness', () => {
  it('requires the owner template on SMS.ir', () => {
    expect(ownerSmsConfigured()).toBe(false);

    process.env.SMS_IR_API_KEY = 'sms-ir-key';
    expect(ownerSmsConfigured()).toBe(false);

    process.env.SMS_IR_OWNER_TEMPLATE_ID = '400005';
    expect(ownerSmsConfigured()).toBe(true);
  });

  it('accepts a complete generic gateway', () => {
    process.env.SMS_API_KEY = 'generic-key';
    process.env.SMS_SENDER = '1000';
    process.env.SMS_API_URL = 'https://sms.example/send';

    expect(ownerSmsConfigured()).toBe(true);
  });
});

describe('inspection booking confirmation SMS', () => {
  const booking = {
    date: '2026-12-29',
    time: '10:30',
    workshop: 'تعمیرگاه شمس‌اله، کیش',
    referenceCode: 'INS-AB12-CD34',
  };

  it('uses its dedicated SMS.ir template with date, time, workshop and code', async () => {
    process.env.SMS_IR_API_KEY = 'sms-ir-key';
    process.env.SMS_IR_TEMPLATE_ID = '100001';
    process.env.SMS_IR_BOOKING_TEMPLATE_ID = '400004';
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ status: 1, data: { messageId: 60 } }), { status: 200 }),
    );

    await expect(sendBookingConfirmationSms('09120000000', booking)).resolves.toEqual({
      delivered: true,
    });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({
      mobile: '09120000000',
      templateId: 400004,
      parameters: [
        { name: 'DATE', value: '2026-12-29' },
        { name: 'TIME', value: '10:30' },
        { name: 'WORKSHOP', value: 'تعمیرگاه شمس‌اله، کیش' },
        { name: 'CODE', value: 'INS-AB12-CD34' },
      ],
    });
  });

  it('does not reuse the login template when the booking template is missing', async () => {
    process.env.SMS_IR_API_KEY = 'sms-ir-key';
    process.env.SMS_IR_TEMPLATE_ID = '100001';

    await expect(sendBookingConfirmationSms('09120000000', booking)).resolves.toEqual({
      delivered: false,
      reason: 'not_configured',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends the full confirmation text through a generic gateway', async () => {
    process.env.SMS_API_KEY = 'generic-key';
    process.env.SMS_SENDER = '1000';
    process.env.SMS_API_URL = 'https://sms.example/send';
    fetchMock.mockResolvedValue(new Response('ok', { status: 200 }));

    await expect(sendBookingConfirmationSms('09120000000', booking)).resolves.toEqual({
      delivered: true,
    });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as { to: string; text: string };
    expect(body.to).toBe('09120000000');
    expect(body.text).toContain('2026-12-29');
    expect(body.text).toContain('10:30');
    expect(body.text).toContain('تعمیرگاه شمس‌اله، کیش');
    expect(body.text).toContain('INS-AB12-CD34');
    expect(body.text).toContain('حاضر شوید');
  });
});
