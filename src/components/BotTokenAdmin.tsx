'use client';

// ============================================
// BotTokenAdmin — replace the Telegram bot token from /admin.
// The token is never shown or returned by the server; the input is cleared
// after submit.
// ============================================

import { useCallback, useEffect, useState } from 'react';
import { Bot, Loader2, KeyRound, CheckCircle2, AlertCircle, RefreshCw } from 'lucide-react';

interface Status {
  source: 'db' | 'env' | 'none';
  encryptionConfigured: boolean;
  working: boolean;
  botUsername?: string | null;
  webhookUrl?: string | null;
  pendingUpdates?: number | null;
  lastError?: string | null;
  updatedAt?: string | null;
}

export default function BotTokenAdmin() {
  const [status, setStatus] = useState<Status | null>(null);
  const [loading, setLoading] = useState(true);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/bot-token');
      if (res.ok) setStatus(await res.json());
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const replace = async () => {
    if (busy || !token.trim()) return;
    setBusy(true);
    setError('');
    setDone('');
    try {
      const res = await fetch('/api/admin/bot-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: token.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Не удалось заменить токен');
      setDone(
        `Готово. Бот @${data.botUsername} работает с новым токеном.` +
          (data.warning ? ` Внимание: ${data.warning}` : '')
      );
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось заменить токен');
    } finally {
      setToken('');
      setBusy(false);
    }
  };

  return (
    <section className="bg-white rounded-3xl shadow-lg p-6 mb-6">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <Bot className="w-5 h-5 text-orange-500" />
          <h2 className="font-semibold text-gray-900">Telegram-бот</h2>
        </div>
        <button type="button" onClick={load} disabled={loading} className="p-2 text-gray-400 hover:text-orange-500" aria-label="Обновить статус">
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Status */}
      {loading && !status ? (
        <p className="text-sm text-gray-400">Проверяем бота…</p>
      ) : status ? (
        <div
          className={`p-3 rounded-xl text-sm mb-4 ${status.working ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-700'}`}
        >
          {status.working ? (
            <>
              Бот <b>@{status.botUsername}</b> работает. Токен{' '}
              {status.source === 'db' ? 'задан здесь, в админке' : 'из настроек Vercel'}.
              {status.lastError && (
                <div className="mt-1 text-amber-700">Последняя ошибка доставки: {status.lastError}</div>
              )}
              {typeof status.pendingUpdates === 'number' && status.pendingUpdates > 5 && (
                <div className="mt-1 text-amber-700">В очереди {status.pendingUpdates} необработанных сообщений.</div>
              )}
            </>
          ) : (
            <>Бот не отвечает с текущим токеном. Если вы отозвали токен в BotFather, вставьте новый ниже.</>
          )}
        </div>
      ) : null}

      {status && !status.encryptionConfigured ? (
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-sm text-amber-800">
          Замена из админки ещё не включена. Нужно один раз добавить в Vercel переменную
          <code className="mx-1 px-1 bg-white rounded">SECRETS_ENC_KEY</code>
          (длинная случайная строка) и сделать Redeploy. После этого здесь появится поле для токена.
        </div>
      ) : (
        <>
          <ol className="text-sm text-gray-600 list-decimal pl-5 space-y-1 mb-3">
            <li>
              В Telegram откройте @BotFather, выберите бота и отзовите старый токен (Revoke). Скопируйте новый.
            </li>
            <li>Вставьте его сюда и нажмите «Заменить». Сайт сам проверит токен и переподключит бота.</li>
          </ol>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="123456789:AA…"
              className="flex-1 px-3 py-2 border border-gray-200 rounded-lg font-mono text-sm focus:ring-2 focus:ring-orange-300 outline-none"
            />
            <button
              type="button"
              onClick={replace}
              disabled={busy || !token.trim()}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-gradient-to-br from-orange-400 to-amber-500 rounded-xl shadow disabled:opacity-50"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />}
              Заменить токен
            </button>
          </div>
          <p className="text-xs text-gray-400 mt-2">
            Токен хранится зашифрованным и нигде не показывается. Принимается только токен этого же бота.
          </p>
        </>
      )}

      {error && (
        <div className="mt-3 p-3 bg-red-50 border border-red-100 rounded-xl text-sm text-red-700 flex gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}
      {done && (
        <div className="mt-3 p-3 bg-green-50 border border-green-100 rounded-xl text-sm text-green-800 flex gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{done}</span>
        </div>
      )}
    </section>
  );
}
