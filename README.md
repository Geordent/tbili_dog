# TbiliDog 🐕

Сайт и система бронирования домашней **передержки собак** в Тбилиси — [tbilidog.ge](https://tbilidog.ge).

## Стек
- **Next.js 16** (App Router) + React 19, Tailwind CSS 4, next-intl (ru / en / ka)
- **Supabase** (PostgreSQL + Auth + Storage) — данные, авторизация, фото питомцев
- **Telegram-бот** (grammY) — заявки, подтверждение броней админом, уведомления клиентам
- Хостинг: **Vercel** (авто-деплой из `main`) + Vercel Cron для фоновых задач

## Возможности
- Лендинг с услугами и ценами (управляются из веб-админки, а не из кода)
- Онлайн-бронирование с проверкой доступности (защита от овербукинга на уровне БД)
- Личный кабинет клиента: профиль, питомцы (с фото), история и отмена своих броней
- Веб-админка:
  - `/admin` — цены, скидки, вместимость, контакты, администраторы
  - `/admin/bookings` — интерактивный календарь броней (цветные дни, создание/редактирование)
  - `/admin/clients` — база клиентов, `/admin/reviews` — отзывы
- Telegram: уведомление о заявке с кнопками «Подтвердить/Отклонить», связь с клиентом, Excel-отчёт

## Документация
- [docs/deploy-production.md](docs/deploy-production.md) — деплой на прод (Supabase + Vercel)
- [docs/security.md](docs/security.md) — безопасность, секреты, результаты аудита
- [docs/admin-guide.md](docs/admin-guide.md) — руководство администратора
- [docs/improvement-plan.md](docs/improvement-plan.md) — план улучшений и TODO
- [docs/seo-plan.md](docs/seo-plan.md) — SEO

## Локальная разработка
```bash
npm install
npm run dev        # http://localhost:3000
npm run lint
npm test           # vitest
```

Переменные окружения и применение миграций — см. [docs/deploy-production.md](docs/deploy-production.md)
и [docs/security.md](docs/security.md). Секреты (`.env*`) в репозиторий **не коммитятся**.
