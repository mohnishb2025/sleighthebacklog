import path from 'node:path';
import { Board, createBoardRunner } from '../../head-elf/src/board.ts';
import { loadConfig } from '../../head-elf/src/config.ts';
import { linearFromEnv } from '../../head-elf/src/linear.ts';
import { exec } from '../../head-elf/src/exec.ts';
import { logError } from '../../head-elf/src/log.ts';
import { errorMessage } from '../../head-elf/src/util.ts';
import { DEFAULT_WORKSHOP_URL } from './discord.ts';
import { startChatBot } from './discord-bot.ts';
import { bypassSecret, secretFrom } from './env.ts';
import { KRAMPUS_ROOT, REPO_ROOT, dryRun, playOnce, runLoop, type Deps, type KrampusConfig } from './krampus.ts';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runPlaytest } from './runner.ts';
import { asVerdict, BASE_SANDBOX, ensureBase, playInSandbox, sandboxMode } from './sandbox.ts';
import { smokePlaytest } from './smoke.ts';
import { log } from '../../head-elf/src/log.ts';

const HELP = `Krampus, the Night Workshop playtester

Usage:
  pnpm krampus once <playtestTaskId>   Claim one playtest task, write and run its playtest, post the verdict
  pnpm krampus dry <playtestTaskId>    Write and run a playtest for a task without claiming, posting or merging
  pnpm krampus run                     Claim ready playtest tasks in the channel every 15 s until stopped
  pnpm krampus smoke <url>             Built-in two-assertion playtest against a URL; writes replay.gif only
  pnpm krampus sandbox-base            Build the Vercel Sandbox base (Playwright + Chromium) if it is missing
  pnpm krampus --help                  Show this help

Env (optional): KRAMPUS_MODEL (default claude-opus-5-5), KRAMPUS_REASONING (default medium),
VERCEL_AUTOMATION_BYPASS_SECRET (or krampus/.env) for protected previews, plus Head Elf's HEAD_ELF_* settings.
KRAMPUS_SANDBOX=on|off: play in Vercel Sandbox microVMs (default: on when a Vercel OIDC token, or VERCEL_TOKEN with
VERCEL_ORG_ID and VERCEL_PROJECT_ID, is available; otherwise Chromium on this machine).
`;

function krampusConfig(): KrampusConfig {
  const base = loadConfig();
  return {
    channel: base.channel,
    droidPath: base.droidPath,
    model: process.env.KRAMPUS_MODEL?.trim() || 'claude-opus-5-5',
    reasoning: process.env.KRAMPUS_REASONING?.trim() || 'medium',
    droidTimeoutMs: 10 * 60_000,
    ghTimeoutMs: base.timeouts.ghMs,
    renewMs: 4 * 60_000,
    pollMs: 15_000,
    workspaceRoot: path.join(KRAMPUS_ROOT, 'workspace'),
    outputRoot: path.join(KRAMPUS_ROOT, 'output'),
    testingMd: path.join(REPO_ROOT, 'apps', 'sleigh-run', 'TESTING.md'),
    droidFile: path.join(REPO_ROOT, '.factory', 'droids', 'krampus.md'),
    bypassSecret: bypassSecret(path.join(KRAMPUS_ROOT, '.env')),
    visionModel: process.env.KRAMPUS_VISION_MODEL?.trim() || 'claude-sonnet-5',
    discordWebhookUrl: secretFrom('DISCORD_WEBHOOK_URL', path.join(KRAMPUS_ROOT, '.env')),
    workshopUrl: (process.env.WORKSHOP_URL?.trim() || DEFAULT_WORKSHOP_URL).replace(/\/+$/, ''),
    sandbox: sandboxMode(),
  };
}

function deps(): Deps {
  const base = loadConfig();
  const board = new Board(createBoardRunner(exec, base.boardScope), { timeoutMs: base.timeouts.boardMs, lease: base.claimLease });
  return { board, exec, config: krampusConfig(), linear: linearFromEnv() };
}

async function main(argv: string[]): Promise<number> {
  const [cmd, arg] = argv;
  if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') {
    console.log(HELP);
    return 0;
  }
  if (cmd === 'smoke') {
    if (!arg) throw new Error('usage: pnpm krampus smoke <url>');
    const config = krampusConfig();
    const outDir = path.join(config.outputRoot, 'smoke');
    const verdict =
      config.sandbox === 'on'
        ? asVerdict(
            await playInSandbox({
              previewUrl: arg,
              prUrl: null,
              // smoke.ts imports only types, so its source runs as is once esbuild strips them.
              source: `${fs.readFileSync(fileURLToPath(new URL('./smoke.ts', import.meta.url)), 'utf8')}\nexport default smokePlaytest;\n`,
              outDir,
              bypassSecret: config.bypassSecret,
              log: (msg) => log('krampus smoke', msg),
            }),
          )
        : await runPlaytest({ previewUrl: arg, prUrl: null, playtest: smokePlaytest, outDir, bypassSecret: config.bypassSecret });
    console.log(JSON.stringify(verdict, null, 2));
    return verdict.verdict === 'PASS' ? 0 : 1;
  }
  if (cmd === 'sandbox-base') {
    await ensureBase((msg) => log('krampus sandbox', msg));
    console.log(`base sandbox ${BASE_SANDBOX} is ready`);
    return 0;
  }
  if (cmd === 'once') {
    if (!arg) throw new Error('usage: pnpm krampus once <playtestTaskId>');
    const outcome = await playOnce(deps(), arg);
    console.log(JSON.stringify(outcome, null, 2));
    return 0;
  }
  if (cmd === 'dry') {
    if (!arg) throw new Error('usage: pnpm krampus dry <playtestTaskId>');
    const result = await dryRun(deps(), arg);
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }
  if (cmd === 'run') {
    const controller = new AbortController();
    process.once('SIGINT', () => controller.abort());
    process.once('SIGTERM', () => controller.abort());
    const d = deps();
    log('krampus', d.config.sandbox === 'on' ? `playtests run in Vercel Sandbox (base ${BASE_SANDBOX})` : 'playtests run in local Chromium (KRAMPUS_SANDBOX off)');
    // Build or find the base sandbox now, so the first playtest does not wait for it and a credentials problem shows
    // up in the logs at start. Failures are only logged: each playtest tries again.
    if (d.config.sandbox === 'on') {
      ensureBase((msg) => log('krampus sandbox', msg)).then(
        () => log('krampus sandbox', `base ${BASE_SANDBOX} is ready`),
        (err: unknown) => logError('krampus sandbox', `base sandbox not ready: ${errorMessage(err)}`),
      );
    }
    // Krampus in Discord chat, when a bot token is set; it runs beside the playtest loop and never stops it.
    const token = secretFrom('DISCORD_BOT_TOKEN', path.join(KRAMPUS_ROOT, '.env'));
    const bot = token
      ? startChatBot({
          token,
          channelId: process.env.DISCORD_CHANNEL_ID?.trim() || undefined,
          workshopUrl: d.config.workshopUrl,
          droidPath: d.config.droidPath,
          model: process.env.KRAMPUS_CHAT_MODEL?.trim() || 'claude-sonnet-5',
          workspaceRoot: d.config.workspaceRoot,
          board: d.board,
          boardChannel: d.config.channel,
          exec,
        })
      : null;
    try {
      await runLoop(d, controller.signal);
    } finally {
      await bot?.stop();
    }
    return 0;
  }
  throw new Error(`unknown command "${cmd}" (try --help)`);
}

const args = process.argv.slice(2).filter((a) => a !== '--');
main(args).then(
  (code) => process.exit(code),
  (err: unknown) => {
    logError('krampus', errorMessage(err));
    process.exit(1);
  },
);
