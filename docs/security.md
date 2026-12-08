# Security Guide for TbiliDog

## Environment Variables

All sensitive data must be stored in environment variables. **Never** commit secrets to the repository.

### Required Variables

```env
# Supabase
NEXT_PUBLIC_SUPABASE_URL=https://xxx.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=eyJ...  # Public key, safe to expose
SUPABASE_SERVICE_ROLE_KEY=eyJ...      # SECRET - never expose!

# Telegram Bot
TELEGRAM_BOT_TOKEN=123456789:ABC...   # SECRET - never expose!
TELEGRAM_ADMIN_GROUP_ID=-1001234...   # Forum group ID
TELEGRAM_ADMIN_CONTROL_THREAD_ID=219  # Admin panel thread ID
TELEGRAM_WEBHOOK_SECRET=your-secret   # SECRET - for webhook verification

# Vercel Cron
CRON_SECRET=your-cron-secret          # SECRET - guards /api/cron/expire-pending

# Encryption of the bot token stored in the DB (mig. 022)
SECRETS_ENC_KEY=64-hex-chars          # SECRET - keep a copy outside Vercel

# Optional: where failure alerts go (default: the "Управление" topic)
TELEGRAM_ALERT_CHAT_ID=
TELEGRAM_ALERT_THREAD_ID=
```

### Webhook Secret Setup

1. Generate a strong random secret:
   ```bash
   openssl rand -hex 32
   ```

2. Add to your `.env.local` (development) or Vercel environment variables:
   ```
   TELEGRAM_WEBHOOK_SECRET=your-generated-secret
   ```

3. Set webhook with the secret token:
   ```bash
   curl -X POST "https://api.telegram.org/bot<BOT_TOKEN>/setWebhook" \
     -H "Content-Type: application/json" \
     -d '{
       "url": "https://your-domain.vercel.app/api/telegram/forum",
       "secret_token": "your-generated-secret"
     }'
   ```

## Security Measures Implemented

### 1. Webhook Secret Verification
- All incoming Telegram updates are verified using `X-Telegram-Bot-Api-Secret-Token` header
- Invalid requests return 403 Forbidden
- Without this, attackers could send fake updates to your webhook

### 2. Rate Limiting
- Max 20 requests per minute per user
- Prevents spam attacks and resource exhaustion
- Uses in-memory LRU cache (resets on cold start, which is fine for Vercel)

### 3. Row Level Security (RLS)
- All database tables have RLS enabled with FORCE
- Users can only access their own data
- Bot uses `service_role` key which bypasses RLS
- `anon` key cannot bypass RLS

### 4. Input Validation
- All API inputs are validated using Zod schemas
- Supabase JS client uses parameterized queries (SQL injection safe)
- No raw SQL queries in the application

### 5. No Hardcoded Secrets
- All secrets loaded from `process.env`
- `.gitignore` excludes `.env*` files
- GET endpoints don't expose sensitive configuration

### 6. Dependency Security
- Using `exceljs` instead of `xlsx` (which had known vulnerabilities)
- Regular `npm audit` checks recommended
- No high/critical vulnerabilities

## Аудит безопасности (2026-06-22)

Проведён полный аудит (баги / гонки / уязвимости). Все **High** и приоритетные **Medium**
закрыты и задеплоены (PR #28–#36):

| ID | Находка | Статус |
|----|---------|--------|
| H1 | Секрет Telegram-вебхука был необязателен (можно было слать поддельные апдейты) | ✅ Обязателен, fail-closed |
| H2 | CSV/формула-инъекция в Excel-отчёте | ✅ Экранирование `= + - @` |
| H3 | `/api/bookings` тарифицировал отключённые/«по договорённости» услуги | ✅ Учёт active + on_request |
| H4 | Авто-отмена pending дёргалась с публичного GET (запись в БД) | ✅ Перенесено в Vercel Cron под `CRON_SECRET` |
| H5 | Сопоставление телефонов по последним 9 цифрам → уведомление чужому | ✅ Точный матч (`toFullPhone`) |
| H6 | Админ-списки грузили все строки без пагинации | ✅ Кап + `.in()`, пагинация `listUsers` |
| M2 | Гонка статусов брони (last-writer-wins) | ✅ Compare-and-swap + 409 |
| M3 | Несатомарное сохранение настроек | ✅ Транзакционный RPC (миграция 016) |
| M5–M9 | Гонка гостевого профиля, владелец фото, fail-open, AbortController, `.maybeSingle()` | ✅ Закрыто |
| L1/L2/L6/L7/L8 | Утечка connect-токена, open-redirect, потеря `0`, разбор возраста, HSTS/Permissions-Policy | ✅ Закрыто |

**Отложено (низкий риск / продуктовое решение):** CSP с nonce, rate-limit IP из доверенного
заголовка (L3), ~~nullable phone для админ-профилей (L10)~~ (закрыто миграцией 019), middleware `getUser` (L9), скидка
за 2-го питомца (L4), `name_ru` cleanup. См. [improvement-plan.md](improvement-plan.md).

**Поведение бронирования (после аудита):** нельзя создать/перенести бронь на прошедшую дату;
прошлые заказы (после даты выезда) — «только просмотр», редактируется лишь заметка;
неподтверждённые брони на прошедший день авто-отменяются (миграция 017).

## Обновление 2026-12 (миграции 018–022 и пакет API)

**Права в БД (018, 019).** Закрыты пути повышения привилегий: бизнес-RPC (`update_business_settings`,
`expire_stale_pending_bookings`, `check_booking_availability`, `get_unavailable_dates`) доступны
только роли `service_role`; у `anon` и `authenticated` отозваны INSERT/UPDATE/DELETE на `profiles`
и `bookings` (раньше залогиненный клиент мог сам поставить себе `role = 'admin'` или создать бронь
со статусом `confirmed`). У всех `SECURITY DEFINER` функций закреплён `search_path`. Записывает
в БД только сервер (service_role), читать клиенты по-прежнему могут свои данные через RLS.

**Вместимость (019).** Триггер `validate_booking` проверяет вместимость только когда строка начинает
занимать место или меняет даты, питомца или владельца. Снижение `max_capacity` больше не блокирует
отмену, отклонение и заметки на переполненных днях и не валит cron авто-отмены. Диапазоны дат
ограничены и внутри БД (максимум 400 дней).

**Телефон (019).** `profiles.phone` может быть NULL (профили OAuth и админов), пустые строки
превращены в NULL. Это чинит ошибку `duplicate key (phone)=()` при входе через Google.

**Токен бота (022, `lib/bot-token.ts`).** Токен хранится в таблице `app_secrets` в зашифрованном виде
(AES-256-GCM, ключ `SECRETS_ENC_KEY`). Таблица закрыта для `anon` и `authenticated`. Замена из `/admin`:
проверка формата, `getMe` (id бота должен совпасть с текущим, защита от подмены на чужого бота),
`setWebhook` с тем же секретом, `getWebhookInfo`, затем сохранение. Токен нигде не логируется
и не возвращается в ответах API. Если ключ потерян, сайт откатывается на env `TELEGRAM_BOT_TOKEN`.

**Бот.** Кнопки callback принимаются только из админ-чатов; не перехватывается чужой топик;
у запросов в Telegram есть таймауты. Первое сообщение любого пользователя открывает ему личный топик.

**Алерты (`lib/alert.ts`).** Сбои, которые раньше были тихими (бронь сохранена, но админ не
уведомлён; cron; деградация календаря; ошибки входа и бота), приходят в админ-чат Telegram.

**Бэкап.** Ночной зашифрованный дамп БД в GitHub Actions (см. [deploy-production.md](deploy-production.md)).

**Бронь и цены.** Сумма всегда считается на сервере общим модулем `lib/pricing-calc.ts` (база, сезонные
периоды, скидка за неделю); сохранённые брони не пересчитываются. Конфликт занятого телефона даёт 409.

**Известные открытые риски (на 2026-12-08):**
1. `/api/leads` (гостевая и договорная заявка) создаёт запись `bookings` со статусом `pending`.
   С миграции 024 заявка **место в календаре не держит** (считаются только подтверждённые брони),
   так что анонимные запросы больше не могут закрыть даты. Спам закрыт в #61: Vercel BotID на POST
   `/api/leads` и `/api/bookings`, скрытое поле-ловушка, лимиты в БД (миграция 025: 3 в час на телефон,
   10 в час на IP-хеш), защита от повторов. Все внешние проверки при сбое пропускают запрос.
2. ~~`/api/bookings` не читает сессию~~ исправлено: `src/lib/client-profile.ts`. Вошедший клиент всегда
   получает бронь в свой профиль; гость с телефоном зарегистрированного аккаунта получает отказ
   («войдите в аккаунт»), гостевая заявка больше не попадает в чужой кабинет.
3. Регистрация по email идёт без подтверждения (своего SMTP нет); сброс пароля через админа
   (`/admin/clients`). Регистрацию ботами пока ничто не ограничивает, кроме лимитов Supabase.

## Supabase RLS Policies

Run this migration to ensure proper RLS setup:

```sql
-- See: supabase/migrations/004_rls_service_role.sql
```

Tables protected:
- `profiles` - User profiles
- `pets` - Pet information
- `bookings` - Booking records
- `telegram_threads` - Telegram user mappings

## Security Checklist

- [ ] Generate and set `TELEGRAM_WEBHOOK_SECRET`
- [ ] Update webhook with `setWebhook` including `secret_token`
- [ ] Generate and set `CRON_SECRET` (Vercel) — guards `/api/cron/expire-pending`
- [ ] Apply all migrations up to `022` (018 privileges, 019 hardening, 020 seasonal prices, 021 reject reason, 022 secrets)
- [ ] Set `SECRETS_ENC_KEY` (and keep a copy outside Vercel)
- [ ] Set GitHub secrets `SUPABASE_DB_URL` and `BACKUP_PASSPHRASE`, run the backup workflow once, test a restore
- [x] Rotate the bot token (it was found in git history): done 2026-12-08 via `/admin`. Still to do: put the new token into Vercel env `TELEGRAM_BOT_TOKEN` (the old revoked one is only a fallback)
- [ ] Run RLS migration `004_rls_service_role.sql` in Supabase
- [ ] Verify RLS is enabled in Supabase Dashboard
- [ ] Run `npm audit` periodically
- [ ] Never commit `.env*` files
- [ ] Use HTTPS for all endpoints

## Incident Response

If you suspect a security breach:

1. **Rotate all secrets immediately**:
   - Generate new `TELEGRAM_BOT_TOKEN` via @BotFather
   - Generate new `SUPABASE_SERVICE_ROLE_KEY` in Supabase Dashboard
   - Generate new `TELEGRAM_WEBHOOK_SECRET`

2. **Update all environment variables** in Vercel/hosting

3. **Re-register webhook** with new secret

4. **Review logs** for suspicious activity

5. **Notify affected users** if data was compromised
