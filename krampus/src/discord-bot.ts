import path from 'node:path';
import { Client, Events, GatewayIntentBits, type Message } from 'discord.js';
import type { Board } from '../../head-elf/src/board.ts';
import type { ExecFn } from '../../head-elf/src/exec.ts';
import { log, logError } from '../../head-elf/src/log.ts';
import { errorMessage, oneLine } from '../../head-elf/src/util.ts';
import {
  askPrompt,
  boardContext,
  clip,
  fetchState,
  fileWish,
  HELP_TEXT,
  parseRequest,
  parseWishReply,
  RateLimiter,
  runChatDroid,
  statusReply,
  wishesInLastHour,
  wishPrompt,
} from './chat.ts';

export interface ChatBotOptions {
  token: string;
  /** Only answer in this channel when set. */
  channelId?: string;
  workshopUrl: string;
  droidPath: string;
  model: string;
  workspaceRoot: string;
  board: Board;
  boardChannel: string;
  exec: ExecFn;
  /** Wishes accepted per hour across everyone (counted from the dashboard). */
  wishesPerHour?: number;
}

const TAG = 'krampus chat';

/**
 * Krampus as a Discord bot: answers @mentions in the channel, keeps a conversation going through replies, and files
 * wishes. Uses only the Guilds and GuildMessages intents: a bot can always read messages that mention it.
 */
export function startChatBot(opts: ChatBotOptions): { stop(): Promise<void> } {
  const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages] });
  const asks = new RateLimiter(5, 10 * 60_000);
  const wishes = new RateLimiter(1, 10 * 60_000);
  const perHour = opts.wishesPerHour ?? 6;
  let seq = 0;

  const reply = (msg: Message, text: string) =>
    msg.reply({ content: clip(text), allowedMentions: { parse: [], repliedUser: false } }).catch((err: unknown) => logError(TAG, `could not reply: ${errorMessage(err)}`));

  const droid = (prompt: string) =>
    runChatDroid(opts.exec, {
      droidPath: opts.droidPath,
      model: opts.model,
      prompt,
      workDir: path.join(opts.workspaceRoot, `chat-${Date.now()}-${++seq}`),
      timeoutMs: 2 * 60_000,
    });

  async function handle(msg: Message): Promise<void> {
    const me = client.user;
    if (!me || msg.author.bot || !msg.mentions.users.has(me.id)) return;
    if (opts.channelId && msg.channelId !== opts.channelId) return;
    const req = parseRequest(msg.content);
    log(TAG, `${req.kind} from ${msg.author.username}`);

    if (req.kind === 'help') return void (await reply(msg, HELP_TEXT));
    if (req.kind === 'status') {
      const state = await fetchState(opts.workshopUrl);
      return void (await reply(msg, statusReply(state, opts.workshopUrl)));
    }
    if (!asks.allow(msg.author.id)) return void (await reply(msg, 'Easy. Five questions every ten minutes. Even Krampus needs to breathe.'));
    if ('sendTyping' in msg.channel) await msg.channel.sendTyping().catch(() => undefined);

    if (req.kind === 'ask') {
      let previous: string | undefined;
      if (msg.reference?.messageId) {
        const ref = await msg.fetchReference().catch(() => null);
        if (ref?.author.id === me.id) previous = ref.content;
      }
      const state = await fetchState(opts.workshopUrl);
      const { text, credits } = await droid(askPrompt(req.text, boardContext(state), previous));
      log(TAG, `answered (${credits ?? '?'} credits)`);
      return void (await reply(msg, text || 'Hmph. I have nothing to say to that.'));
    }

    // A wish: the same caps as the web form, counted from Board through the dashboard.
    const state = await fetchState(opts.workshopUrl);
    if (wishesInLastHour(state) >= perHour) return void (await reply(msg, `The elves already took ${perHour} wishes this hour. Try again later.`));
    if (!wishes.allow(msg.author.id)) return void (await reply(msg, 'One wish every ten minutes per person. The elves have small hands.'));
    const { text } = await droid(wishPrompt(req.text));
    const parsed = parseWishReply(text);
    if ('error' in parsed) return void (await reply(msg, `I won't put that on the Nice List: ${parsed.error}`));
    const { build } = await fileWish(opts.board, opts.boardChannel, parsed.wish);
    const w = parsed.wish;
    await reply(
      msg,
      [
        `On the Nice List: **${w.title}** (${w.skill}).`,
        ...w.criteria.map((c) => `- ${c}`),
        `The elves are bidding now. Follow it: ${opts.workshopUrl}/toys/${encodeURIComponent(build)}`,
      ].join('\n'),
    );
  }

  client.on(Events.MessageCreate, (msg) => {
    handle(msg).catch(async (err: unknown) => {
      logError(TAG, errorMessage(err));
      await reply(msg, `My lantern flickered: ${oneLine(errorMessage(err), 200)}`);
    });
  });
  client.once(Events.ClientReady, (c) => log(TAG, `logged in to Discord as ${c.user.tag}${opts.channelId ? ` (channel ${opts.channelId} only)` : ''}`));
  client.on(Events.Error, (err) => logError(TAG, errorMessage(err)));
  client.login(opts.token).catch((err: unknown) => logError(TAG, `could not log in to Discord: ${errorMessage(err)}`));

  return {
    async stop() {
      await client.destroy().catch(() => undefined);
    },
  };
}
