// Pure helpers & constants for Studio (Sound mode).
// Extracted from Sound.tsx to keep the editor component focused on UI state.

import type { SoundSequence, SoundStep } from '../../audio/runtime/sound-engine';
import {
  trackMeta,
  parseStepUnit,
  type Genre,
  type Pattern,
  type RegionId,
  type StepUnit,
  type Velocity,
  type VoiceId,
} from '../../patterns/types';
import type { ColorFx } from '../../patterns/types-sound';

export const COLOR_FX_TYPES: ColorFx['type'][] = ['none', 'overdrive', 'bitcrush', 'filter'];

export const REGION_OPTIONS: readonly RegionId[] = [
  'turkey-ottoman', 'arabic-swana', 'persia', 'india',
  'west-africa', 'modern-african', 'north-east-african',
  'cuba-afrocaribbean', 'brazil', 'andean-south-america', 'caribbean',
  'balkans', 'iberia-flamenco', 'caucasus-mediterranean',
  'gamelan-southeast-asia', 'east-asia', 'central-asian-pacific',
  'celtic-europe', 'electronic-western', 'global-electronic',
  'underground-electronic', 'internet-born', 'exercise',
] as const;

export const GENRE_OPTIONS: readonly Genre[] = [
  'folk-dance', 'classical', 'devotional', 'popular',
  'electronic', 'hip-hop', 'jazz', 'ceremonial', 'exercise',
] as const;

export const SUBDIVISION_OPTIONS = [3, 4, 5, 6, 7, 8, 9, 12, 16];

export const NUM_CHANNELS = 5;
/** Hard cap on Studio channels — Pattern.tracks only carries 5 voice
 *  keys (KK/SN/HH/OH/CP), so beyond 5 the round-trip with Practice
 *  would lose channels. */
export const MAX_CHANNELS = 5;

export interface MeterPreset {
  label: string;
  grouping: number[];
  stepUnit: StepUnit;
}

export const SOUND_METERS: MeterPreset[] = [
  { label: '4/4',  grouping: [4, 4, 4, 4],    stepUnit: 16 },
  { label: '3/4',  grouping: [4, 4, 4],       stepUnit: 16 },
  { label: '6/8',  grouping: [3, 3],          stepUnit: 8 },
  { label: '5/8',  grouping: [2, 3],          stepUnit: 8 },
  { label: '7/8',  grouping: [2, 2, 3],       stepUnit: 8 },
  { label: '9/8',  grouping: [2, 2, 2, 3],    stepUnit: 8 },
  { label: '11/8', grouping: [2, 2, 3, 2, 2], stepUnit: 8 },
  { label: '12/8', grouping: [3, 3, 3, 3],    stepUnit: 8 },
];

export const sumGroup = (g: number[]): number => g.reduce((a, b) => a + b, 0);

export function defaultColorFx(type: ColorFx['type']): ColorFx {
  switch (type) {
    case 'none':      return { type: 'none' };
    case 'overdrive': return { type: 'overdrive', drive: 0.5, tone: 2000, mix: 0.5 };
    case 'bitcrush':  return { type: 'bitcrush', bits: 8, rate: 8000, mix: 0.5 };
    case 'filter':    return { type: 'filter', mode: 'lp', cutoff: 2000, q: 1, mix: 1 };
  }
}

export function kebabId(name: string): string {
  const base = name
    .normalize('NFD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'pattern';
  return `${base}-${Date.now().toString(36)}`;
}

export function emptySequence(stepsPerBar: number): SoundSequence {
  return Array.from({ length: NUM_CHANNELS }, () =>
    Array<SoundStep>(stepsPerBar).fill(0),
  );
}

/** Resize each row to `newSteps` — truncate if shorter, pad with 0s if longer. */
export function resizeSequence(seq: SoundSequence, newSteps: number): SoundSequence {
  return seq.map((row) => {
    if (row.length === newSteps) return row;
    if (row.length > newSteps) return row.slice(0, newSteps);
    return [...row, ...Array<SoundStep>(newSteps - row.length).fill(0)];
  });
}

/** Translate session.pattern into the MeterPreset shape Studio's UI uses. */
export function meterFromPattern(p: Pattern): MeterPreset {
  const match = SOUND_METERS.find(
    (m) => m.stepUnit === p.stepUnit && m.grouping.join(',') === p.grouping.join(','),
  );
  if (match) return match;
  return {
    label: p.timeSig,
    grouping: p.grouping.slice(),
    stepUnit: parseStepUnit(p.stepUnit) ?? 16,
  };
}

const VOICE_ORDER: VoiceId[] = ['KK', 'SN', 'HH', 'OH', 'CP'];

/** Translate voice-keyed Pattern.tracks into Studio's positional SoundSequence. */
export function sequenceFromPattern(p: Pattern, count: number): SoundSequence {
  const out: SoundSequence = [];
  const limit = Math.min(count, VOICE_ORDER.length);
  for (let i = 0; i < limit; i++) {
    const voiceId = VOICE_ORDER[i];
    const track = voiceId ? p.tracks[voiceId] : undefined;
    if (!track) {
      out.push(Array<SoundStep>(p.steps).fill(0));
      continue;
    }
    const meta = trackMeta(track, p.steps);
    if (!meta.pattern || meta.pattern.length === 0) {
      out.push(Array<SoundStep>(p.steps).fill(0));
      continue;
    }
    const cycle = meta.cycle;
    const row: SoundStep[] = [];
    for (let s = 0; s < cycle; s++) {
      row.push((meta.pattern[s % meta.pattern.length] ?? 0) as SoundStep);
    }
    out.push(row);
  }
  return out;
}

/** Reverse of sequenceFromPattern — write Studio's positional rows back into Pattern.tracks. */
export function tracksFromSequence(seq: SoundSequence): Pattern['tracks'] {
  const out: Pattern['tracks'] = {};
  for (let i = 0; i < Math.min(seq.length, VOICE_ORDER.length); i++) {
    const voiceId = VOICE_ORDER[i];
    out[voiceId] = seq[i].slice() as Velocity[];
  }
  return out;
}

/** 3-char abbreviation derived from a channel's display name. */
export function shortFor(label: string): string {
  return label.trim().slice(0, 3) || '·';
}
