import { describe, expect, it } from 'vitest';
import type { Verdict } from '../verdict.ts';
import { verdictHeadline, verdictMarkdown } from '../verdict.ts';
import { parseVision, pickEvenly, visionPrompt } from '../vision.ts';

describe('pickEvenly', () => {
  it('keeps the first and last and spaces the rest', () => {
    expect(pickEvenly([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 4)).toEqual([0, 3, 6, 9]);
  });

  it('returns everything when there are few items', () => {
    expect(pickEvenly([1, 2], 4)).toEqual([1, 2]);
    expect(pickEvenly([], 4)).toEqual([]);
  });
});

describe('parseVision', () => {
  it('reads the JSON reply, clamping confidence and dropping an empty bug', () => {
    expect(parseVision('{ "visible": true, "confidence": 0.93, "bug": "" }')).toEqual({ visible: true, confidence: 0.93 });
    expect(parseVision('Here you go:\n```json\n{"visible": false, "confidence": 1.4, "bug": "stars drawn over the HUD"}\n```')).toEqual({
      visible: false,
      confidence: 1,
      bug: 'stars drawn over the HUD',
    });
  });

  it('is null for anything else', () => {
    expect(parseVision('I could not open the images.')).toBeNull();
    expect(parseVision('{"confidence": 0.5}')).toBeNull();
  });
});

describe('visionPrompt', () => {
  it('names the frames, the feature and every criterion, and asks for JSON only', () => {
    const p = visionPrompt({ title: 'Twinkling stars', details: 'Stars twinkle.', criteria: ['At least 40 stars', 'Brightness changes'], skill: 'fx' }, ['frame-1.jpg', 'frame-2.jpg']);
    expect(p).toContain('frame-1.jpg, frame-2.jpg');
    expect(p).toContain('"Twinkling stars"');
    expect(p).toContain('2. Brightness changes');
    expect(p).toContain('"visible"');
  });
});

describe('vision on the verdict', () => {
  const v: Verdict = {
    verdict: 'PASS',
    assertions: [{ name: 'C1: stars', pass: true }],
    consoleErrors: [],
    gifPath: null,
    durationMs: 5000,
    previewUrl: 'https://p.vercel.app',
    prUrl: null,
    vision: { visible: false, confidence: 0.8, bug: 'no stars in frame 2' },
  };

  it('is reported in the PR comment but does not change the verdict', () => {
    expect(verdictHeadline(v)).toBe('Krampus: PASS');
    expect(verdictMarkdown(v)).toContain('Vision check (advisory): feature NOT visible, confidence 0.80 - no stars in frame 2');
  });
});
