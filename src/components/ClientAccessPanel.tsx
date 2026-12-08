'use client';

// ============================================
// ClientAccessPanel — admin sets a new password / confirms the email /
// deletes a client's login account (/admin/clients).
// ============================================

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { KeyRound, Loader2, Trash2, MailCheck, Shuffle } from 'lucide-react';
import { MIN_ADMIN_SET_PASSWORD } from '@/lib/user-access';

function randomPassword(): string {
  // No look-alike characters (0/O, 1/l/I) so it is easy to dictate.
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const buf = new Uint32Array(10);
  crypto.getRandomValues(buf);
  return Array.from(buf, (n) => chars[n % chars.length]).join('');
}

export default function ClientAccessPanel({
  profileId,
  emailConfirmed,
  bookingsCount,
  canDelete,
  deleteBlockedReason,
}: {
  profileId: string;
  emailConfirmed: boolean;
  bookingsCount: number;
  canDelete: boolean;
  deleteBlockedReason?: string;
}) {
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState<'' | 'password' | 'confirm' | 'delete'>('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const call = async (kind: 'password' | 'confirm' | 'delete', init: RequestInit) => {
    setBusy(kind);
    setError('');
    setNotice('');
    try {
      const res = await fetch(`/api/admin/clients/${profileId}/access`, init);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Ошибка');
      return data as { mode?: 'unlink' | 'full' };
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
      return null;
    } finally {
      setBusy('');
    }
  };

  const setNewPassword = async () => {
    const pw = password;
    const ok = await call('password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'set_password', password: pw }),
    });
    if (ok) {
      setNotice(`Пароль изменён: ${pw}. Передайте его клиенту, он сможет сменить его позже.`);
      setPassword('');
      router.refresh();
    }
  };

  const confirmEmail = async () => {
    const ok = await call('confirm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'confirm_email' }),
    });
    if (ok) {
      setNotice('Почта подтверждена, клиент может войти.');
      router.refresh();
    }
  };

  const deleteAccount = async () => {
    const text =
      bookingsCount > 0
        ? `Удалить аккаунт для входа?\n\nКлиент и его брони (${bookingsCount}) останутся в базе как гостевые. Войти в этот аккаунт будет нельзя.`
        : 'Удалить аккаунт полностью?\n\nУ клиента нет броней, профиль и питомцы удалятся. Отменить нельзя.';
    if (!window.confirm(text)) return;
    const ok = await call('delete', { method: 'DELETE' });
    if (ok) router.refresh();
  };

  return (
    <div className="border border-gray-100 rounded-xl p-3 space-y-3">
      <p className="text-xs font-semibold text-gray-500 flex items-center gap-1.5">
        <KeyRound className="w-3.5 h-3.5" /> Доступ к аккаунту
      </p>

      {!emailConfirmed && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-amber-700">Почта не подтверждена</span>
          <button
            type="button"
            onClick={confirmEmail}
            disabled={!!busy}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-100 text-amber-800 hover:bg-amber-200 disabled:opacity-50"
          >
            {busy === 'confirm' ? <Loader2 className="w-4 h-4 animate-spin" /> : <MailCheck className="w-4 h-4" />}
            Подтвердить почту
          </button>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <input
          type="text"
          autoComplete="off"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder={`Новый пароль, от ${MIN_ADMIN_SET_PASSWORD} символов`}
          className="flex-1 min-w-[180px] px-3 py-2 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-orange-300 outline-none"
        />
        <button
          type="button"
          onClick={() => setPassword(randomPassword())}
          title="Придумать пароль"
          className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-gray-100 text-gray-700 hover:bg-gray-200 text-sm"
        >
          <Shuffle className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={setNewPassword}
          disabled={!!busy || password.length < MIN_ADMIN_SET_PASSWORD}
          className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-orange-500 text-white hover:bg-orange-600 disabled:opacity-50 text-sm"
        >
          {busy === 'password' && <Loader2 className="w-4 h-4 animate-spin" />}
          Задать пароль
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={deleteAccount}
          disabled={!!busy || !canDelete}
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm text-red-600 hover:bg-red-50 disabled:opacity-40"
        >
          {busy === 'delete' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
          Удалить аккаунт
        </button>
        {!canDelete && deleteBlockedReason && (
          <span className="text-xs text-gray-400">{deleteBlockedReason}</span>
        )}
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}
      {notice && <p className="text-sm text-green-700 break-all">{notice}</p>}
    </div>
  );
}
