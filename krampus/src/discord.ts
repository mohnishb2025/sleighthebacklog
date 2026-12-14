import fs from 'node:fs';
import { oneLine } from '../../head-elf/src/util.ts';
import { isHostile, type Verdict } from './verdict.ts';

/** Where people see the workshop; the toy's timeline is `<WORKSHOP_URL>/toys/<toyId>`. */
export const DEFAULT_WORKSHOP_URL = 'https://night-workshop-rosy.vercel.app';

const COLOR = { PASS: 0x2e8b57, BROKEN: 0xc0392b, BLOCKED: 0x7f8c8d } as const;

export interface DiscordVerdictInput {
  verdict: Verdict;
  title: string;
  toyId: string;
  attempt: number;
  elf: string | null;
  bid: number | null;
  goldDelta: number | null;
  shippedUrl: string | null;
  workshopUrl: string;
  /** True when the GIF will be attached to the message. */
  hasGif: boolean;
}

interface Embed {
  title: string;
  url?: string;
  color: number;
  description?: string;
  fields: { name: string; value: string; inline?: boolean }[];
  image?: { url: string };
  footer?: { text: string };
}

export interface DiscordMessage {
  content?: string;
  embeds: Embed[];
  allowed_mentions: { parse: string[] };
}

/** The webhook message for one Krampus verdict. Pure, so it can be tested. */
export function verdictMessage(i: DiscordVerdictInput): DiscordMessage {
  const v = i.verdict;
  const failed = v.assertions.filter((a) => !a.pass && !isHostile(a));
  const warnings = v.assertions.filter((a) => !a.pass && isHostile(a)).length;
  const lines: string[] = [];
  if (v.verdict === 'BLOCKED') lines.push(`Could not play it: ${oneLine(v.reason ?? 'unknown reason', 200)}`);
  for (const a of failed.slice(0, 3)) lines.push(`✗ ${oneLine(a.detail ? `${a.name}: ${a.detail}` : a.name, 220)}`);
  if (failed.length > 3) lines.push(`…and ${failed.length - 3} more`);
  if (v.consoleErrors.length > 0) lines.push(`Console error: ${oneLine(v.consoleErrors[0] ?? '', 160)}`);
  if (v.verdict === 'PASS') lines.push(`All ${v.assertions.length - warnings} checks held${warnings ? ` (${warnings} hostile warning${warnings === 1 ? '' : 's'})` : ''}.`);

  const fields: Embed['fields'] = [];
  if (i.elf) fields.push({ name: 'Elf', value: i.bid !== null ? `${i.elf} (bid ${i.bid}g)` : i.elf, inline: true });
  if (i.goldDelta !== null) fields.push({ name: 'Gold', value: `${i.goldDelta >= 0 ? '+' : ''}${i.goldDelta}g`, inline: true });
  fields.push({ name: 'Attempt', value: String(i.attempt), inline: true });
  if (v.vision) {
    fields.push({
      name: 'Vision check',
      value: `${v.vision.visible ? 'visible' : 'not visible'} · ${v.vision.confidence.toFixed(2)}${v.vision.bug ? ` · ${oneLine(v.vision.bug, 120)}` : ''}`,
      inline: false,
    });
  }
  const links = [
    v.prUrl ? `[Pull request](${v.prUrl})` : null,
    v.previewUrl ? `[Preview](${v.previewUrl})` : null,
    i.shippedUrl ? `[Live game](${i.shippedUrl})` : null,
    `[Timeline](${i.workshopUrl}/toys/${encodeURIComponent(i.toyId)})`,
  ].filter(Boolean);
  fields.push({ name: 'Links', value: links.join(' · '), inline: false });

  const label = v.verdict === 'PASS' && i.shippedUrl ? 'PASS, shipped' : v.verdict;
  return {
    embeds: [
      {
        title: oneLine(`Krampus: ${label} - ${i.title}`, 250),
        url: `${i.workshopUrl}/toys/${encodeURIComponent(i.toyId)}`,
        color: COLOR[v.verdict],
        description: lines.join('\n').slice(0, 1500) || undefined,
        fields,
        ...(i.hasGif ? { image: { url: 'attachment://replay.gif' } } : {}),
        footer: { text: 'The Night Workshop' },
      },
    ],
    allowed_mentions: { parse: [] },
  };
}

export function onDutyMessage(workshopUrl: string): DiscordMessage {
  return {
    content: `Krampus is on duty and watching the Nice List. Make a wish: ${workshopUrl}`,
    embeds: [],
    allowed_mentions: { parse: [] },
  };
}

/** Discord caps webhook uploads at 8 MB without boosts; leave room for the JSON part. */
const MAX_GIF_BYTES = 7.5 * 1024 * 1024;

/** Posts to a Discord webhook, with the replay GIF attached when it exists and is small enough. Throws on failure. */
export async function postToDiscord(webhookUrl: string, message: DiscordMessage, gifPath?: string | null, timeoutMs = 15_000): Promise<void> {
  const form = new FormData();
  const gif = gifPath && fs.existsSync(gifPath) && fs.statSync(gifPath).size <= MAX_GIF_BYTES ? gifPath : null;
  const body = gif ? message : { ...message, embeds: message.embeds.map(({ image: _image, ...e }) => e) };
  form.append('payload_json', JSON.stringify(body));
  // The embed refers to the upload as attachment://replay.gif, so the file name is fixed.
  if (gif) form.append('files[0]', new Blob([fs.readFileSync(gif)], { type: 'image/gif' }), 'replay.gif');
  const res = await fetch(webhookUrl, { method: 'POST', body: form, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`Discord webhook answered HTTP ${res.status}`);
}
