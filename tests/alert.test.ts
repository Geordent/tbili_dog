import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { alertAdmin, _resetAlertThrottle } from '@/lib/alert';
import { invalidateBotToken } from '@/lib/bot-token';

describe('alertAdmin', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    _resetAlertThrottle();
    invalidateBotToken();
    fetchMock.mockReset().mockResolvedValue(new Response('{"ok":true}'));
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    process.env.TELEGRAM_BOT_TOKEN = '123:abc';
    process.env.TELEGRAM_ADMIN_GROUP_ID = '-100500';
    process.env.TELEGRAM_ADMIN_CONTROL_THREAD_ID = '219';
    delete process.env.TELEGRAM_ALERT_CHAT_ID;
    delete process.env.TELEGRAM_ALERT_THREAD_ID;
  });
  afterEach(() => vi.unstubAllGlobals());

  it('posts an escaped message to the admin control topic', async () => {
    await alertAdmin('cron/expire-pending', new Error('boom <script>'), { ref: 'AB12' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.chat_id).toBe('-100500');
    expect(body.message_thread_id).toBe(219);
    expect(body.text).toContain('boom &lt;script&gt;');
    expect(body.text).toContain('ref: AB12');
  });

  it('throttles identical alerts', async () => {
    await alertAdmin('x', 'same');
    await alertAdmin('x', 'same');
    await alertAdmin('x', 'different');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('prefers a dedicated alert chat and never throws', async () => {
    process.env.TELEGRAM_ALERT_CHAT_ID = '-999';
    fetchMock.mockRejectedValueOnce(new Error('network down'));
    await expect(alertAdmin('y', 'z')).resolves.toBeUndefined();
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.chat_id).toBe('-999');
    expect(body.message_thread_id).toBeUndefined();
  });

  it('is a no-op without Telegram config', async () => {
    delete process.env.TELEGRAM_BOT_TOKEN;
    invalidateBotToken();
    await alertAdmin('z', 'nope');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
