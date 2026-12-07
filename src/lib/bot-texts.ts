// ============================================
// Texts the bot sends on its own (not admin replies).
// Language follows the Telegram client language of the user: ru / ka / en,
// anything else gets English.
// ============================================

export type BotLang = 'ru' | 'ka' | 'en';

export function pickBotLang(languageCode: string | undefined | null): BotLang {
  const code = (languageCode || '').toLowerCase().slice(0, 2);
  if (code === 'ru' || code === 'ka' || code === 'en') return code;
  // Ukrainian / Belarusian speakers usually read Russian as well.
  if (code === 'uk' || code === 'be') return 'ru';
  return 'en';
}

const FIRST_MESSAGE_REPLY: Record<BotLang, string> = {
  ru: '✅ Спасибо, мы получили ваше сообщение и ответим в ближайшее время. Ответ придёт сюда, в этот чат.',
  ka: '✅ გმადლობთ, თქვენი შეტყობინება მივიღეთ და უახლოეს დროში გიპასუხებთ. პასუხი მოვა ამავე ჩატში.',
  en: '✅ Thank you, we received your message and will reply soon. The answer will come right here in this chat.',
};

/** Sent once, when a person writes to the bot for the first time (their personal topic is created). */
export function firstMessageReply(languageCode: string | undefined | null): string {
  return FIRST_MESSAGE_REPLY[pickBotLang(languageCode)];
}
