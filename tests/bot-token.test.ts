import { describe, it, expect, vi } from 'vitest';
import { encryptSecret, decryptSecret } from '@/lib/secret-box';
import { botIdFromToken, isValidBotTokenFormat } from '@/lib/bot-token';
import { rotateBotToken, type RotateDeps } from '@/lib/bot-token-rotation';

const OLD = '7000000001:AAold_old_old_old_old_old_old_old_old0';
const NEW = '7000000001:AAnew_new_new_new_new_new_new_new_new1';
const OTHER = '8000000002:AAoth_oth_oth_oth_oth_oth_oth_oth_oth2';

describe('secret-box', () => {
  it('round-trips and detects a wrong key or tampering', () => {
    const boxed = encryptSecret(NEW, 'k1-long-random');
    expect(boxed.startsWith('v1.')).toBe(true);
    expect(boxed).not.toContain('AAnew');
    expect(decryptSecret(boxed, 'k1-long-random')).toBe(NEW);
    expect(decryptSecret(boxed, 'other-key')).toBeNull();
    const parts = boxed.split('.');
    parts[3] = parts[3].slice(0, -2) + (parts[3].endsWith('AA') ? 'BB' : 'AA');
    expect(decryptSecret(parts.join('.'), 'k1-long-random')).toBeNull();
    expect(decryptSecret('garbage', 'k1-long-random')).toBeNull();
  });
});

describe('token helpers', () => {
  it('validates format and extracts the bot id', () => {
    expect(isValidBotTokenFormat(NEW)).toBe(true);
    expect(isValidBotTokenFormat('hello')).toBe(false);
    expect(botIdFromToken(NEW)).toBe(7000000001);
    expect(botIdFromToken(null)).toBeNull();
  });
});

function tgMock(opts: { getMeOk?: boolean; meId?: number; webhookOk?: boolean } = {}) {
  const calls: string[] = [];
  const fetchFn = vi.fn(async (url: string) => {
    const method = url.split('/').pop()!;
    calls.push(method);
    const body =
      method === 'getMe'
        ? { ok: opts.getMeOk ?? true, result: { id: opts.meId ?? 7000000001, username: 'TbiliDogBot' } }
        : method === 'setWebhook'
          ? { ok: opts.webhookOk ?? true, description: opts.webhookOk === false ? 'bad url' : undefined }
          : { ok: true, result: { url: 'https://tbilidog.ge/api/telegram/forum', pending_update_count: 0 } };
    return new Response(JSON.stringify(body));
  });
  return { fetchFn: fetchFn as unknown as typeof fetch, calls };
}

function deps(over: Partial<RotateDeps> & { fetchFn: typeof fetch }): RotateDeps & { saved: string[] } {
  const saved: string[] = [];
  return {
    currentToken: OLD,
    webhookUrl: 'https://tbilidog.ge/api/telegram/forum',
    webhookSecret: 's3cret',
    save: async (t) => {
      saved.push(t);
    },
    saved,
    ...over,
  };
}

describe('rotateBotToken', () => {
  it('happy path: verifies, saves, re-registers the webhook with the secret', async () => {
    const m = tgMock();
    const d = deps({ fetchFn: m.fetchFn });
    const r = await rotateBotToken(`  ${NEW}  `, d);
    expect(r).toMatchObject({ ok: true, botUsername: 'TbiliDogBot', pendingUpdates: 0 });
    expect(d.saved).toEqual([NEW]);
    expect(m.calls).toEqual(['getMe', 'setWebhook', 'getWebhookInfo']);
    const setBody = JSON.parse(((m.fetchFn as unknown as ReturnType<typeof vi.fn>).mock.calls[1][1] as RequestInit).body as string);
    expect(setBody).toMatchObject({ secret_token: 's3cret', url: 'https://tbilidog.ge/api/telegram/forum' });
  });

  it('refuses another bot, garbage and a token Telegram rejects, saving nothing', async () => {
    for (const [tok, mock] of [
      [OTHER, tgMock()],
      ['not-a-token', tgMock()],
      [NEW, tgMock({ getMeOk: false })],
      [NEW, tgMock({ meId: 123 })],
    ] as const) {
      const d = deps({ fetchFn: mock.fetchFn });
      const r = await rotateBotToken(tok, d);
      expect(r.ok).toBe(false);
      expect(d.saved).toEqual([]);
    }
  });

  it('first setup (no current token) accepts any valid bot', async () => {
    const m = tgMock({ meId: 8000000002 });
    const d = deps({ fetchFn: m.fetchFn, currentToken: null });
    expect((await rotateBotToken(OTHER, d)).ok).toBe(true);
  });

  it('webhook failure still keeps the new token and returns a warning', async () => {
    const m = tgMock({ webhookOk: false });
    const d = deps({ fetchFn: m.fetchFn });
    const r = await rotateBotToken(NEW, d);
    expect(r.ok).toBe(true);
    expect(d.saved).toEqual([NEW]);
    expect(r.ok && r.warning).toMatch(/вебхук не обновился/);
  });

  it('refuses without a webhook secret', async () => {
    const d = deps({ fetchFn: tgMock().fetchFn, webhookSecret: '' });
    expect((await rotateBotToken(NEW, d)).ok).toBe(false);
  });
});
