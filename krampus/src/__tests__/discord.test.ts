import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { onDutyMessage, postToDiscord, verdictMessage, type DiscordVerdictInput } from '../discord.ts';
import type { Verdict } from '../verdict.ts';

const base: Verdict = {
  verdict: 'PASS',
  assertions: [
    { name: 'C1: At least 40 stars', pass: true },
    { name: 'C2: Brightness changes', pass: true },
    { name: 'Hostile: key spam', pass: false, detail: 'jitter' },
  ],
  consoleErrors: [],
  gifPath: '/tmp/replay.gif',
  durationMs: 5000,
  previewUrl: 'https://sleigh-p.vercel.app',
  prUrl: 'https://github.com/o/r/pull/7',
  vision: { visible: true, confidence: 0.6 },
};

const input = (over: Partial<DiscordVerdictInput> = {}): DiscordVerdictInput => ({
  verdict: base,
  title: 'Twinkling stars',
  toyId: 'msg_toy_1',
  attempt: 1,
  elf: 'Holly',
  bid: 14,
  goldDelta: 14,
  shippedUrl: 'https://sleigh-run-chi.vercel.app',
  workshopUrl: 'https://workshop.example',
  hasGif: true,
  ...over,
});

describe('verdictMessage', () => {
  it('builds a green embed for a shipped PASS with gold, vision, links and the GIF', () => {
    const m = verdictMessage(input());
    const e = m.embeds[0]!;
    expect(e.title).toBe('Krampus: PASS, shipped - Twinkling stars');
    expect(e.url).toBe('https://workshop.example/toys/msg_toy_1');
    expect(e.color).toBe(0x2e8b57);
    expect(e.description).toBe('All 2 checks held (1 hostile warning).');
    expect(e.fields).toEqual(
      expect.arrayContaining([
        { name: 'Elf', value: 'Holly (bid 14g)', inline: true },
        { name: 'Gold', value: '+14g', inline: true },
        { name: 'Vision check', value: 'visible · 0.60', inline: false },
      ]),
    );
    expect(e.fields.find((f) => f.name === 'Links')?.value).toContain('[Live game](https://sleigh-run-chi.vercel.app)');
    expect(e.image).toEqual({ url: 'attachment://replay.gif' });
    expect(m.allowed_mentions).toEqual({ parse: [] });
  });

  it('lists the failed criteria for BROKEN, not the hostile warnings', () => {
    const broken: Verdict = {
      ...base,
      verdict: 'BROKEN',
      assertions: [
        { name: 'C1: At least 40 stars', pass: false, detail: 'only 12' },
        { name: 'Hostile: key spam', pass: false },
      ],
    };
    const e = verdictMessage(input({ verdict: broken, goldDelta: -7, shippedUrl: null, hasGif: false })).embeds[0]!;
    expect(e.title).toBe('Krampus: BROKEN - Twinkling stars');
    expect(e.color).toBe(0xc0392b);
    expect(e.description).toBe('✗ C1: At least 40 stars: only 12');
    expect(e.fields.find((f) => f.name === 'Gold')?.value).toBe('-7g');
    expect(e.image).toBeUndefined();
  });

  it('leaves out elf and gold when there was no auction', () => {
    const e = verdictMessage(input({ elf: null, bid: null, goldDelta: null })).embeds[0]!;
    expect(e.fields.map((f) => f.name)).toEqual(['Attempt', 'Vision check', 'Links']);
  });
});

describe('postToDiscord', () => {
  async function capture(run: (url: string) => Promise<void>, status = 204): Promise<{ type: string; body: string }> {
    let got = { type: '', body: '' };
    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        got = { type: req.headers['content-type'] ?? '', body: Buffer.concat(chunks).toString('latin1') };
        res.statusCode = status;
        res.end();
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const { port } = server.address() as { port: number };
    try {
      await run(`http://127.0.0.1:${port}/webhook`);
    } finally {
      server.close();
    }
    return got;
  }

  it('sends payload_json and the GIF as multipart', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'krampus-discord-'));
    const gif = path.join(dir, 'replay.gif');
    fs.writeFileSync(gif, Buffer.from('GIF89a-fake'));
    const got = await capture((url) => postToDiscord(url, verdictMessage(input()), gif));
    expect(got.type).toMatch(/^multipart\/form-data; boundary=/);
    expect(got.body).toContain('name="payload_json"');
    expect(got.body).toContain('attachment://replay.gif');
    expect(got.body).toMatch(/name="files\[0\]"; filename="replay.gif"/);
    expect(got.body).toContain('GIF89a-fake');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('drops the image from the embed when there is no GIF file', async () => {
    const got = await capture((url) => postToDiscord(url, verdictMessage(input()), '/no/such/replay.gif'));
    expect(got.body).not.toContain('attachment://replay.gif');
    expect(got.body).not.toContain('name="files[0]"');
  });

  it('throws when Discord refuses', async () => {
    await expect(capture((url) => postToDiscord(url, onDutyMessage('https://w.example')), 404)).rejects.toThrow(/HTTP 404/);
  });
});

describe('onDutyMessage', () => {
  it('mentions nobody and links the workshop', () => {
    const m = onDutyMessage('https://workshop.example');
    expect(m.content).toContain('https://workshop.example');
    expect(m.allowed_mentions).toEqual({ parse: [] });
  });
});
