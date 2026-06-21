'use client';

// ============================================
// ReviewsAdmin — manage landing-page client reviews (CRUD)
// ============================================

import { useState } from 'react';
import { Loader2, Plus, Check, Trash2, Eye, EyeOff, Star, Pencil, AlertCircle } from 'lucide-react';

interface Review {
  id: string;
  author: string;
  text: string;
  rating: number;
  source: string | null;
  sort_order: number;
  active: boolean;
}

const SOURCE_LABELS: Record<string, string> = {
  google: 'Google',
  yandex: 'Яндекс',
  manual: 'Вручную',
};

const empty = { author: '', text: '', rating: 5, source: 'google' as 'google' | 'yandex' | 'manual' };

function Stars({ n }: { n: number }) {
  return (
    <span className="inline-flex">
      {Array.from({ length: 5 }).map((_, i) => (
        <Star key={i} className={`w-4 h-4 ${i < n ? 'text-amber-400 fill-amber-400' : 'text-gray-300'}`} />
      ))}
    </span>
  );
}

export default function ReviewsAdmin({ initialReviews }: { initialReviews: Review[] }) {
  const [reviews, setReviews] = useState<Review[]>(initialReviews);
  const [form, setForm] = useState({ ...empty });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const reload = async () => {
    const res = await fetch('/api/admin/reviews');
    const data = await res.json();
    if (res.ok) setReviews(data.reviews || []);
  };

  const submit = async () => {
    if (busy || !form.author.trim() || !form.text.trim()) return;
    setBusy(true);
    setError('');
    try {
      const res = editingId
        ? await fetch(`/api/admin/reviews/${editingId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(form),
          })
        : await fetch('/api/admin/reviews', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(form),
          });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Ошибка');
      setForm({ ...empty });
      setEditingId(null);
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка');
    } finally {
      setBusy(false);
    }
  };

  const patch = async (id: string, body: Partial<Review>) => {
    setBusy(true);
    try {
      await fetch(`/api/admin/reviews/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      await reload();
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    setBusy(true);
    try {
      await fetch(`/api/admin/reviews/${id}`, { method: 'DELETE' });
      await reload();
    } finally {
      setBusy(false);
    }
  };

  const startEdit = (r: Review) => {
    setEditingId(r.id);
    setForm({
      author: r.author,
      text: r.text,
      rating: r.rating,
      source: (r.source as 'google' | 'yandex' | 'manual') || 'manual',
    });
  };

  return (
    <div className="space-y-6">
      {/* Add / edit form */}
      <section className="bg-white rounded-3xl shadow-lg p-6">
        <h2 className="font-semibold text-gray-900 mb-4">
          {editingId ? 'Изменить отзыв' : 'Добавить отзыв'}
        </h2>
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input className="input" placeholder="Имя клиента" value={form.author}
              onChange={(e) => setForm((f) => ({ ...f, author: e.target.value }))} />
            <select className="input" value={form.source}
              onChange={(e) => setForm((f) => ({ ...f, source: e.target.value as 'google' | 'yandex' | 'manual' }))}>
              <option value="google">Google</option>
              <option value="yandex">Яндекс</option>
              <option value="manual">Вручную</option>
            </select>
          </div>
          <textarea className="input resize-none" rows={3} placeholder="Текст отзыва (скопируй с карт)"
            value={form.text} onChange={(e) => setForm((f) => ({ ...f, text: e.target.value }))} />
          <div className="flex items-center gap-3">
            <span className="text-sm text-gray-600">Оценка:</span>
            <div className="flex">
              {Array.from({ length: 5 }).map((_, i) => (
                <button key={i} type="button" onClick={() => setForm((f) => ({ ...f, rating: i + 1 }))}>
                  <Star className={`w-6 h-6 ${i < form.rating ? 'text-amber-400 fill-amber-400' : 'text-gray-300'}`} />
                </button>
              ))}
            </div>
          </div>
          {error && <p className="inline-flex items-center gap-1 text-red-600 text-sm"><AlertCircle className="w-4 h-4" /> {error}</p>}
          <div className="flex gap-2">
            <button type="button" disabled={busy} onClick={submit}
              className="inline-flex items-center gap-2 px-4 py-2 bg-orange-500 hover:bg-orange-600 disabled:bg-orange-300 text-white text-sm font-medium rounded-xl">
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : editingId ? <Check className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
              {editingId ? 'Сохранить' : 'Добавить'}
            </button>
            {editingId && (
              <button type="button" onClick={() => { setEditingId(null); setForm({ ...empty }); }}
                className="px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 rounded-xl">Отмена</button>
            )}
          </div>
        </div>
      </section>

      {/* List */}
      <section className="bg-white rounded-3xl shadow-lg p-6">
        <h2 className="font-semibold text-gray-900 mb-4">Отзывы ({reviews.length})</h2>
        {reviews.length === 0 ? (
          <p className="text-sm text-gray-400">Пока нет отзывов. Добавь первый — скопируй с Google/Яндекс Карт.</p>
        ) : (
          <ul className="space-y-3">
            {reviews.map((r) => (
              <li key={r.id} className={`border rounded-2xl p-4 ${r.active ? 'border-gray-100' : 'border-gray-100 bg-gray-50 opacity-70'}`}>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-gray-900">{r.author}</span>
                    <Stars n={r.rating} />
                    {r.source && <span className="text-xs text-gray-400">· {SOURCE_LABELS[r.source] || r.source}</span>}
                  </div>
                  {!r.active && <span className="text-xs text-gray-400">скрыт</span>}
                </div>
                <p className="text-sm text-gray-600">{r.text}</p>
                <div className="flex flex-wrap gap-2 mt-3">
                  <button type="button" disabled={busy} onClick={() => patch(r.id, { active: !r.active })}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs text-gray-600 bg-gray-50 hover:bg-gray-100 rounded-lg">
                    {r.active ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    {r.active ? 'Скрыть' : 'Показать'}
                  </button>
                  <button type="button" disabled={busy} onClick={() => startEdit(r)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs text-gray-600 bg-gray-50 hover:bg-gray-100 rounded-lg">
                    <Pencil className="w-3.5 h-3.5" /> Изменить
                  </button>
                  <button type="button" disabled={busy} onClick={() => remove(r.id)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs text-red-600 bg-red-50 hover:bg-red-100 rounded-lg">
                    <Trash2 className="w-3.5 h-3.5" /> Удалить
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
