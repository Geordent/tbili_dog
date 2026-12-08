// Telegram bot: admin panel buttons. Moved out of the route as is.
import { ADMIN_GROUP_ID } from './shared';

// Admin menu button texts (for backward compatibility with text input)
export const ADMIN_BTN_BOOKINGS = '🎛 Управление бронями';
export const ADMIN_BTN_STATS = '📊 Статистика';
export const ADMIN_BTN_EXPORT = '📉 Скачать Отчет';

// Inline button callback data
export const ADMIN_CB_BOOKINGS = 'adm_menu_bookings';
export const ADMIN_CB_STATS = 'adm_menu_stats';
export const ADMIN_CB_EXPORT = 'adm_menu_export';

// Check if message is from admin group
export function isAdminGroup(chatId: number): boolean {
  return chatId === ADMIN_GROUP_ID;
}

/**
 * Get admin panel inline keyboard
 */
export function getAdminPanelKeyboard() {
  return {
    inline_keyboard: [
      [{ text: ADMIN_BTN_BOOKINGS, callback_data: ADMIN_CB_BOOKINGS }],
      [
        { text: ADMIN_BTN_STATS, callback_data: ADMIN_CB_STATS },
        { text: ADMIN_BTN_EXPORT, callback_data: ADMIN_CB_EXPORT },
      ],
    ],
  };
}
