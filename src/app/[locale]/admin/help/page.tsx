// ============================================
// Admin page: plain-language guide with scenarios (content: src/content/admin-help.ts)
// ============================================

import { redirect } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { ArrowLeft, BookOpen, CalendarDays, Lightbulb, AlertTriangle, ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from '@/i18n/routing';
import { getAdminContext } from '@/lib/admin';
import { ADMIN_HELP, type HelpBlock } from '@/content/admin-help';

interface PageProps {
  params: Promise<{ locale: string }>;
}

/** `code` in help text -> <code>. Everything else is plain text (no HTML). */
function rich(text: string): ReactNode {
  return text.split(/(`[^`]+`)/g).map((part, i) =>
    part.startsWith('`') && part.endsWith('`') ? (
      <code key={i} className="px-1.5 py-0.5 rounded bg-orange-50 text-orange-700 text-[0.9em]">
        {part.slice(1, -1)}
      </code>
    ) : (
      <span key={i}>{part}</span>
    )
  );
}

function Block({ b }: { b: HelpBlock }) {
  switch (b.type) {
    case 'p':
      return <p className="text-gray-700 leading-relaxed">{rich(b.text)}</p>;
    case 'list':
      return (
        <ul className="space-y-1.5 text-gray-700 leading-relaxed list-disc pl-5">
          {b.items.map((t, i) => (
            <li key={i}>{rich(t)}</li>
          ))}
        </ul>
      );
    case 'steps':
      return (
        <ol className="space-y-1.5 text-gray-700 leading-relaxed list-decimal pl-5">
          {b.items.map((t, i) => (
            <li key={i}>{rich(t)}</li>
          ))}
        </ol>
      );
    case 'tip':
      return (
        <div className="flex gap-2 p-3 rounded-xl bg-green-50 border border-green-200 text-sm text-green-900">
          <Lightbulb className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{rich(b.text)}</span>
        </div>
      );
    case 'warn':
      return (
        <div className="flex gap-2 p-3 rounded-xl bg-amber-50 border border-amber-200 text-sm text-amber-900">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{rich(b.text)}</span>
        </div>
      );
    case 'colors':
      return (
        <div className="grid gap-2 sm:grid-cols-2">
          {b.items.map((c) => (
            <div key={c.label} className="flex items-center gap-3 p-2 rounded-xl bg-white border border-gray-100">
              <span className={`w-8 h-8 rounded-lg shrink-0 ${c.color}`} />
              <span className="text-sm text-gray-700">
                <b>{c.label}</b>: {c.text}
              </span>
            </div>
          ))}
        </div>
      );
    case 'scenario':
      return (
        <details className="group rounded-2xl border border-gray-100 bg-white open:shadow-sm">
          <summary className="flex items-center justify-between gap-3 cursor-pointer list-none p-4 font-medium text-gray-900">
            <span>{b.title}</span>
            <ChevronDown className="w-4 h-4 text-gray-400 transition-transform group-open:rotate-180 shrink-0" />
          </summary>
          <div className="px-4 pb-4 space-y-3 text-sm">
            <p className="text-gray-500">
              <b className="text-gray-700">Ситуация.</b> {rich(b.situation)}
            </p>
            <ol className="space-y-1.5 text-gray-700 list-decimal pl-5">
              {b.steps.map((s, i) => (
                <li key={i}>{rich(s)}</li>
              ))}
            </ol>
            {b.result && (
              <p className="p-3 rounded-xl bg-orange-50 text-orange-900">
                <b>Результат.</b> {rich(b.result)}
              </p>
            )}
          </div>
        </details>
      );
  }
}

export default async function AdminHelpPage({ params }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);

  const admin = await getAdminContext();
  if (!admin) {
    redirect(`/${locale}`);
  }

  return (
    <div className="min-h-screen bg-pattern">
      <header className="glass border-b border-orange-100 sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16">
            <Link href="/" className="flex items-center gap-2 group">
              <div className="w-10 h-10 bg-gradient-to-br from-orange-400 to-amber-500 rounded-xl flex items-center justify-center shadow-lg shadow-orange-200">
                <span className="text-white text-xl">🐕</span>
              </div>
              <span className="font-bold text-gray-900 text-lg">TbiliDog</span>
            </Link>
            <div className="flex items-center gap-1">
              <Link
                href="/admin/bookings"
                className="hidden sm:flex items-center gap-2 px-3 py-2 text-sm font-medium text-gray-700 hover:text-orange-600"
              >
                <CalendarDays className="w-4 h-4" />
                <span>Брони</span>
              </Link>
              <Link
                href="/admin"
                className="flex items-center gap-2 px-3 py-2 text-sm font-medium text-gray-700 hover:text-orange-600"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Настройки</span>
              </Link>
            </div>
          </div>
        </div>
      </header>

      <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
        <div className="mb-6">
          <div className="inline-flex items-center gap-2 px-4 py-2 bg-white rounded-full shadow-md mb-4">
            <BookOpen className="w-4 h-4 text-orange-500" />
            <span className="text-sm font-medium text-gray-700">Для администраторов</span>
          </div>
          <h1 className="text-2xl md:text-3xl font-bold text-gray-900">Инструкция</h1>
          <p className="text-sm text-gray-500 mt-1">
            Как работать с заявками, календарём, клиентами и ботом. Сценарии раскрываются по нажатию.
          </p>
        </div>

        {/* Contents */}
        <nav className="bg-white rounded-3xl shadow-lg p-5 mb-6">
          <p className="text-xs font-semibold text-gray-500 mb-2">Содержание</p>
          <ul className="grid gap-1 sm:grid-cols-2 text-sm">
            {ADMIN_HELP.map((s) => (
              <li key={s.id}>
                <a href={`#${s.id}`} className="text-gray-700 hover:text-orange-600">
                  {s.emoji} {s.title}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="space-y-6">
          {ADMIN_HELP.map((s) => (
            <section key={s.id} id={s.id} className="bg-white/80 backdrop-blur rounded-3xl shadow-lg p-5 sm:p-6 scroll-mt-20">
              <h2 className="text-lg font-bold text-gray-900 mb-4">
                {s.emoji} {s.title}
              </h2>
              <div className="space-y-3">
                {s.blocks.map((b, i) => (
                  <Block key={i} b={b} />
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
