import { initBotId } from 'botid/client/core';

// Vercel BotID (basic, free): the wish form's POST carries a browser challenge that /api/wish checks before filing a
// wish, because every wish spends AI credits and can ship code.
initBotId({
  protect: [{ path: '/api/wish', method: 'POST' }],
});
