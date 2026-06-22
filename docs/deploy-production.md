# Прод: облачный Supabase + переменные в Vercel

Пошагово, для запуска боевого сайта на `tbilidog.ge`.

## 1. Создать облачный проект Supabase
1. https://supabase.com → Sign in → **New project**.
2. Organization (любая) → Name: `tbilidog` → задай **Database Password** (сохрани его!) →
   Region: ближе к Грузии (напр. `Central EU (Frankfurt)`) → **Create**.
3. Подожди ~2 минуты, пока проект поднимется.

## 2. Применить схему БД (миграции 000–017)

**Вариант A — CLI (рекомендуется):**
```bash
npx supabase login                 # откроет браузер, выдаст токен
npx supabase link --project-ref <PROJECT_REF>   # ref из URL проекта / Settings → General
npx supabase db push               # применит все миграции из supabase/migrations
```

**Вариант B — SQL Editor (если CLI не зашёл):**
1. Сгенерируй бандл: `node scripts/build-prod-bundle.js` → создаст `supabase/_prod_bundle.sql`.
2. Supabase → **SQL Editor** → New query → вставь содержимое `_prod_bundle.sql` → **Run**.

> Бакет хранилища `pet-photos` создаётся миграцией `012` автоматически.

## 3. Забрать ключи проекта
Supabase → **Settings → API**:
- **Project URL** → это `NEXT_PUBLIC_SUPABASE_URL`
- **anon public** ключ → `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- **service_role** ключ (секрет!) → `SUPABASE_SERVICE_ROLE_KEY`

## 4. Прописать переменные в Vercel
Vercel → проект → **Settings → Environment Variables** → добавь (scope: **Production**, можно и Preview):

| Переменная | Значение |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | `https://<ref>.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | anon-ключ из шага 3 |
| `SUPABASE_SERVICE_ROLE_KEY` | service_role-ключ (секрет) |
| `NEXT_PUBLIC_SITE_URL` | `https://www.tbilidog.ge` |
| `NEXT_PUBLIC_TELEGRAM_BOT_USERNAME` | username бота без `@` |
| `TELEGRAM_BOT_TOKEN` | токен бота (секрет) |
| `TELEGRAM_WEBHOOK_SECRET` | случайная строка (`openssl rand -hex 32`) |
| `CRON_SECRET` | случайная строка — защищает `/api/cron/expire-pending` (Vercel сам шлёт `Authorization: Bearer`) |
| `TELEGRAM_ADMIN_GROUP_ID` | id форум-группы (напр. `-1001234...`) |
| `TELEGRAM_ADMIN_CHAT_ID` | id чата для заявок (можно = group id) |
| `TELEGRAM_ADMIN_CONTROL_THREAD_ID` | id топика «Управление» (необязательно) |

Значения возьми из локального `.env.local` (Telegram-переменные те же; Supabase — новые из шага 3).

## 5. Передеплоить
Vercel → **Deployments** → у последнего прод-деплоя «…» → **Redeploy**
(или просто запушь/смержи — деплой стартует сам). Без редеплоя новые env не подхватятся.

## 6. После деплоя — обязательно
1. **Supabase → Authentication → URL Configuration:**
   - Site URL: `https://www.tbilidog.ge`
   - Redirect URLs: `https://www.tbilidog.ge/**` (и `https://tbilidog.ge/**`)
2. **Сделать себя админом** (SQL Editor), после первого входа на сайте:
   ```sql
   update profiles set role='admin'
   where auth_user_id = (select id from auth.users where email='ТВОЙ_EMAIL');
   ```
3. **Выставить контакты/ник** в `/admin` (телефон, Telegram личный ник, Instagram).
4. **Telegram-вебхук** (решение по плану 4.4): для работы кнопок «Подтвердить/Отклонить»
   и «Связаться/Обработано» вебхук должен указывать на
   `https://www.tbilidog.ge/api/telegram/forum` (а не на livegram.io):
   ```bash
   curl -X POST "https://api.telegram.org/bot<TOKEN>/setWebhook" \
     -H "Content-Type: application/json" \
     -d '{"url":"https://www.tbilidog.ge/api/telegram/forum","secret_token":"<TELEGRAM_WEBHOOK_SECRET>"}'
   ```
   `secret_token` ДОЛЖЕН совпадать с переменной `TELEGRAM_WEBHOOK_SECRET` в Vercel.

## Бесплатный тариф Supabase — будет ли работать?
- **Лимиты Free:** 500 МБ БД, 1 ГБ хранилища, 5 ГБ трафика/мес, 50 000 MAU авторизаций,
  2 проекта. Для мини-отеля это с запасом — данных мало (профили, питомцы, брони, лиды).
- **Главное ограничение:** проект **ставится на паузу после 7 дней БЕЗ активности**.
  Для живого сайта с реальным трафиком это не проблема — любые запросы обнуляют таймер.
  Риск только если сайт совсем «спящий» неделю; тогда его нужно вручную разбудить в дашборде.
- **Бэкапы:** на Free автоматических ежедневных бэкапов нет (есть на Pro).
- **Вывод:** для старта и небольшого бизнеса Free **работает корректно и не «отвалится»
  сам по себе**, пока есть активность. Переходить на **Pro ($25/мес)** есть смысл, когда
  нужны: гарантия без авто-паузы, ежедневные бэкапы, больше ресурсов.
