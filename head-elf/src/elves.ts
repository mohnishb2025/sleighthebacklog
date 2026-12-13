import fs from 'node:fs';
import { isRecord } from './util.ts';

export interface Elf {
  name: string;
  /** Board profile, `elf-<name>`. */
  profile: string;
  droidModelId: string;
  tagline: string;
  gatewayModel?: string;
  avatar?: string;
}

const PROFILE = /^elf-[a-z0-9][a-z0-9-]*$/;

function requiredString(raw: Record<string, unknown>, key: string, where: string): string {
  const value = raw[key];
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${where}: "${key}" must be a non-empty string`);
  return value.trim();
}

function optionalString(raw: Record<string, unknown>, key: string, where: string): string | undefined {
  const value = raw[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${where}: "${key}" must be a non-empty string when set`);
  return value.trim();
}

/** Accepts an array of elves, `{ "elves": [...] }`, or a single elf object. */
export function parseElves(value: unknown): Elf[] {
  const list: unknown[] = Array.isArray(value)
    ? value
    : isRecord(value) && Array.isArray(value.elves)
      ? value.elves
      : isRecord(value) && 'name' in value
        ? [value]
        : [];
  if (list.length === 0) throw new Error('elves.json must list at least one elf');
  const elves = list.map((raw, i): Elf => {
    const where = `elves.json entry ${i + 1}`;
    if (!isRecord(raw)) throw new Error(`${where}: must be an object`);
    const elf: Elf = {
      name: requiredString(raw, 'name', where),
      profile: requiredString(raw, 'profile', where),
      droidModelId: requiredString(raw, 'droidModelId', where),
      tagline: requiredString(raw, 'tagline', where),
    };
    const gatewayModel = optionalString(raw, 'gatewayModel', where);
    const avatar = optionalString(raw, 'avatar', where);
    if (gatewayModel) elf.gatewayModel = gatewayModel;
    if (avatar) elf.avatar = avatar;
    if (!PROFILE.test(elf.profile)) throw new Error(`${where}: profile must look like elf-<name> (lowercase)`);
    return elf;
  });
  for (const key of ['name', 'profile'] as const) {
    const seen = new Set<string>();
    for (const elf of elves) {
      const v = elf[key].toLowerCase();
      if (seen.has(v)) throw new Error(`elves.json: duplicate ${key} "${elf[key]}"`);
      seen.add(v);
    }
  }
  return elves;
}

export function loadElves(file: string): Elf[] {
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`Cannot read elves file ${file}: ${err instanceof Error ? err.message : String(err)}`);
  }
  return parseElves(raw);
}

/** The named elf (by name or profile), or the first one. */
export function pickElf(elves: Elf[], name?: string): Elf {
  if (!name) {
    const first = elves[0];
    if (!first) throw new Error('No elves configured');
    return first;
  }
  const wanted = name.toLowerCase();
  const elf = elves.find((e) => e.name.toLowerCase() === wanted || e.profile === wanted);
  if (!elf) throw new Error(`No elf named "${name}". Known: ${elves.map((e) => e.name).join(', ')}`);
  return elf;
}
