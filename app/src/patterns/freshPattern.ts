// Factory for a fresh 4-channel, 4/4, 808 starter pattern shared by
// Practice and Studio "+ New" actions, plus musical step rescaling
// when doubling (×2) or halving (÷2) grid definition.

import type { Pattern, Velocity } from './types';

/** Create a clean 4-channel (Kick, Snare, Hat, Open Hat) 4/4 starter
 *  pattern with TR-808 sounds at native quarter-note definition (4 steps,
 *  1/4 note grid). Users can tap ×2 to subdivide to 8ths or 16ths anytime. */
export function createFresh808Pattern(name = 'New Pattern'): Pattern {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'new-pattern';
  return {
    id: `${slug}-${Date.now().toString(36)}`,
    name,
    origin: 'Custom',
    tradition: 'user',
    builtIn: false,
    genre: 'popular',
    timeSig: '4/4',
    grouping: [1, 1, 1, 1],
    steps: 4,
    stepUnit: 4,
    bpm: { default: 110, min: 40, max: 240 },
    tracks: {
      KK: [0, 0, 0, 0] as Velocity[],
      SN: [0, 0, 0, 0] as Velocity[],
      HH: [0, 0, 0, 0] as Velocity[],
      OH: [0, 0, 0, 0] as Velocity[],
    },
    defaultKit: '808',
    region: 'electronic-western',
    difficulty: 'beginner',
    tags: ['custom', '808'],
    swingable: true,
    swingDefault: 0.5,
  };
}

/** Detach an edited built-in Library pattern into a fresh custom pattern.
 *  Clears cultural provenance (origin, region, country, story, sources,
 *  instruments, mnemonics, relatedIds) and renames to "New Pattern" unless
 *  the user's edit explicitly supplied a custom name. */
export function detachFromLibrary(prev: Pattern, next: Pattern): Pattern {
  if (!prev.builtIn) return next;
  const userRenamed = next.name !== prev.name;
  const nextName = userRenamed ? next.name : 'New Pattern';
  const sameSteps = next.steps === prev.steps;
  return {
    ...next,
    id: `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: nextName,
    builtIn: false,
    origin: 'Custom',
    tradition: 'user',
    region: 'electronic-western',
    country: undefined,
    story: undefined,
    sources: undefined,
    instruments: undefined,
    relatedIds: undefined,
    mnemonics: undefined,
    grooveOffsets: sameSteps ? next.grooveOffsets : undefined,
    tags: ['custom'],
  };
}

/** Resize or musically rescale a step array when switching meter or
 *  doubling/halving grid definition (×2 keeps every hit on its exact
 *  beat with empty subdivisions in between; ÷2 keeps downbeat hits). */
export function rescaleSteps<T extends number>(
  cur: readonly T[],
  targetSteps: number,
  mode?: 'double' | 'halve',
): T[] {
  const out = Array.from({ length: targetSteps }, () => 0 as T);
  if (mode === 'double') {
    for (let i = 0; i < cur.length; i++) {
      const dest = i * 2;
      if (dest < targetSteps) out[dest] = cur[i];
    }
    return out;
  }
  if (mode === 'halve') {
    for (let i = 0; i < targetSteps; i++) {
      const src = i * 2;
      if (src < cur.length) out[i] = cur[src];
    }
    return out;
  }
  for (let i = 0; i < Math.min(cur.length, targetSteps); i++) {
    out[i] = cur[i];
  }
  return out;
}
