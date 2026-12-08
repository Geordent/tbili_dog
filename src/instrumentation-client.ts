// Vercel BotID: invisible bot check attached to the public booking forms.
// The server side is in src/lib/form-guard.ts (checkBotId). In development
// BotID skips the browser part and the server treats requests as human.
import { initBotId } from 'botid/client/core';

initBotId({
  protect: [
    { path: '/api/leads', method: 'POST' },
    { path: '/api/bookings', method: 'POST' },
  ],
});
