# Прод: облачный Supabase + переменные в Vercel

Пошагово, для запуска боевого сайта на `tbilidog.ge`.

## 1. Создать облачный проект Supabase
1. https://supabase.com → Sign in → **New project**.
2. Organization (любая) → Name: `tbilidog` → задай **Database Password** (сохрани его!) →
   Region: ближе к Грузии (напр. `Central EU (Frankfurt)`) → **Create**.
3. Подожди ~2 минуты, пока проект поднимется.

## 2. Применить схему БД (миграции 000–022)

> **Важно для уже работающего прода.** Если база заливалась через SQL Editor, таблица истории
> миграций пуста, и `supabase db push` попытается заново выполнить всё с самой первой миграции.
> Для уже живой базы используй процедуру из раздела «Обновление прода» ниже, а не `db push`.

**Вариант A — CLI (рекомендуется для новой пустой базы):**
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
| `SECRETS_ENC_KEY` | длинная случайная строка (`openssl rand -hex 32`), ключ шифрования токена бота в БД. Сохрани копию вне Vercel: без неё сохранённый токен не расшифровать (сайт тогда вернётся на `TELEGRAM_BOT_TOKEN`, поэтому эту переменную не удаляй). Пометь как Sensitive |
| `TELEGRAM_ALERT_CHAT_ID` | необязательно: чат для алертов о сбоях. Без неё алерты идут в топик «Управление» |
| `TELEGRAM_ALERT_THREAD_ID` | необязательно: топик для алертов |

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

## Обновление прода (новые миграции на живой базе)

Делается вручную, по шагам. Не запускай `supabase db push` на прод вслепую.

1. **Бэкап до изменений.** Нужен `pg_dump` версии 17 (в Supabase Postgres 17, `pg_dump` 16 откажется).
   Подключение: Supabase → Connect → **Session pooler** (порт 5432, пользователь `postgres.<ref>`).
   Direct connection работает только по IPv6 и у многих не подключается. Пароль базы можно сбросить
   в Settings → Database (приложение от него не зависит, оно ходит по API-ключам).
   ```bash
   pg_dump -h <pooler-host> -p 5432 -U postgres.<ref> -d postgres \
     --no-owner --no-privileges --schema=public --schema=auth --schema=storage -Fc -f prod-<дата>.dump
   pg_restore --list prod-<дата>.dump | head   # проверить, что файл читается
   ```
   Файл содержит данные клиентов: хранить вне репозитория, никому не пересылать.
2. **Проверка до.** Запрос только на чтение: какие миграции уже применены (флаги по объектам),
   число броней и профилей. Запомни числа.
3. **Применить миграции** в SQL Editor одним запросом внутри транзакции (всё или ничего,
   запросы идемпотентны). Пакет собирается из файлов `supabase/migrations/0NN_*.sql`; для полной
   схемы есть `node scripts/build-prod-bundle.js`.
4. **Проверка после.** Те же числа броней и профилей, все новые объекты на месте, права закрыты
   (`supabase/checks/0NN_verify.sql`).
5. **Если история миграций ведётся CLI**, согласуй её: `supabase migration list`, при необходимости
   `supabase migration repair --status applied <версия>`.
6. **Мержить код, который требует миграций, только после шагов 3 и 4.**
7. **Смоук:** календарь на лендинге грузится, заявка приходит в Telegram, кнопки «Подтвердить/Отклонить»
   работают, сохранение `/admin` проходит, отмена из кабинета работает. Затем ошибки в рантайме Vercel.
8. **Откат:** `supabase/rollback/0NN_rollback.sql` (есть для 018 и 019).

## Бэкапы (Supabase Free не делает автобэкапов)

Ночной зашифрованный дамп делает GitHub Actions (`.github/workflows/db-backup.yml`, 03:17 по Тбилиси).
Пока секреты не заданы, задача завершается без действий. Чтобы включить:

1. GitHub → репозиторий → Settings → Secrets and variables → Actions → New repository secret.
2. `SUPABASE_DB_URL`: Session pooler URI из Supabase → Connect (не direct host).
3. `BACKUP_PASSPHRASE`: длинная случайная строка. Сохрани её ещё и вне GitHub.
4. Запусти workflow вручную (Actions → DB backup → Run workflow) и проверь, что артефакт создан.
5. Проверь восстановление: расшифровать (`gpg --batch --passphrase ... -d файл.gpg | tar xz`) и
   загрузить в локальную БД. Не покрыто: файлы Storage (фото питомцев).

Артефакты хранятся 30 дней. Дополнительно делай ручной `pg_dump` перед каждым изменением схемы.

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
