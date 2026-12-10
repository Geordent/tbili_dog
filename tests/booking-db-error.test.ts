import { describe, it, expect } from 'vitest';
import { visitBusyReason } from '@/lib/booking-db-error';

const db = 'Booking not available: На дату 2031-05-10 ситтер уже занят у другого клиента. Выберите другой день';

describe('visitBusyReason', () => {
  it('shows the taken-day reason from the DB without the technical prefix', () => {
    expect(visitBusyReason(db)).toBe('На дату 2031-05-10 ситтер уже занят у другого клиента. Выберите другой день');
  });
  it('for the admin drops the advice meant for the client', () => {
    expect(visitBusyReason(db, true)).toBe('На дату 2031-05-10 ситтер уже занят у другого клиента');
  });
  it('ignores other trigger errors', () => {
    expect(visitBusyReason('Booking not available: На дату 2031-05-10 все места заняты')).toBeNull();
    expect(visitBusyReason('Booking not available: На дату 2031-05-10 приём закрыт')).toBeNull();
    expect(visitBusyReason(undefined)).toBeNull();
  });
});
