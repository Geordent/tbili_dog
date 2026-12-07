// Reasons for rejecting / cancelling a booking, shown to the client.
// Codes are short so they fit Telegram callback_data (64 bytes with a UUID).

export const MAX_STATUS_REASON = 300;

export const REJECT_REASONS = {
  ns: 'На выбранные даты нет свободных мест',
  nc: 'Не удалось связаться с вами для подтверждения',
  pu: 'К сожалению, мы не сможем принять вашего питомца. Напишите нам, обсудим варианты',
} as const;

export type RejectReasonCode = keyof typeof REJECT_REASONS;

export const REJECT_REASON_BUTTONS: { code: RejectReasonCode | 'x'; label: string }[] = [
  { code: 'ns', label: 'Нет мест' },
  { code: 'nc', label: 'Не дозвонились' },
  { code: 'pu', label: 'Не подходит питомец' },
  { code: 'x', label: 'Без причины' },
];

export function reasonFromCode(code: string): string | null {
  return (REJECT_REASONS as Record<string, string>)[code] ?? null;
}
