'use client';

// One admin menu on every admin page: "Панель администратора" with the
// help button next to it, then the tabs. The current page is the coloured
// tab; the others look plain. Before, each page had its own links and the
// always-orange "Брони и календарь" button looked like the active tab.

import { Link, usePathname } from '@/i18n/routing';
import { Settings, CalendarDays, Users, Star, BookOpen, BarChart3 } from 'lucide-react';

const TABS = [
  { href: '/admin', label: 'Настройки бизнеса', Icon: Settings },
  { href: '/admin/bookings', label: 'Брони и календарь', Icon: CalendarDays },
  { href: '/admin/clients', label: 'База клиентов', Icon: Users },
  { href: '/admin/reviews', label: 'Отзывы', Icon: Star },
  { href: '/admin/stats', label: 'Статистика', Icon: BarChart3 },
] as const;

const ACTIVE =
  'text-white bg-gradient-to-br from-orange-400 to-amber-500 border-transparent shadow-lg shadow-orange-200';
const IDLE =
  'text-gray-700 bg-white border-gray-200 shadow-sm hover:bg-orange-50 hover:border-orange-200 hover:text-orange-700';

export default function AdminNav() {
  const pathname = usePathname();
  const isHelp = pathname.startsWith('/admin/help');

  return (
    <nav aria-label="Меню администратора" className="mb-6">
      <div className="flex items-center gap-2 mb-4">
        <span className="inline-flex items-center gap-2 px-3 sm:px-4 py-2 bg-white rounded-full shadow-md min-w-0">
          <Settings className="w-4 h-4 text-orange-500" />
          <span className="text-xs sm:text-sm font-medium text-gray-700 whitespace-nowrap">Панель администратора</span>
        </span>
        <Link
          href="/admin/help"
          aria-current={isHelp ? 'page' : undefined}
          className={`inline-flex items-center gap-1.5 px-3 sm:px-4 py-2 text-xs sm:text-sm font-semibold rounded-full border whitespace-nowrap transition-colors ${
            isHelp ? ACTIVE : IDLE
          }`}
        >
          <BookOpen className="w-4 h-4" />
          Инструкция
        </Link>
      </div>
      <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2">
        {TABS.map(({ href, label, Icon }) => {
          const active = href === '/admin' ? pathname === '/admin' : pathname.startsWith(href);
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? 'page' : undefined}
              className={`inline-flex items-center justify-center sm:justify-start gap-2 px-3 sm:px-4 py-2 text-sm font-semibold rounded-xl border transition-colors ${
                active ? ACTIVE : IDLE
              }`}
            >
              <Icon className="w-4 h-4" />
              {label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
