import { describe, expect, it } from 'vitest';
import { createFresh808Pattern, detachFromLibrary, rescaleSteps } from './freshPattern';
import { PatternSchema } from './schema';
import type { Pattern } from './types';

describe('createFresh808Pattern', () => {
  it('builds a schema-valid 4-channel 4/4 quarter-note TR-808 starter', () => {
    const p = createFresh808Pattern('My Groove');
    expect(PatternSchema.safeParse(p).success).toBe(true);
    expect(p.builtIn).toBe(false);
    expect(p.timeSig).toBe('4/4');
    expect(p.steps).toBe(4);
    expect(p.stepUnit).toBe(4);
    expect(p.grouping).toEqual([1, 1, 1, 1]);
    expect(p.defaultKit).toBe('808');
    expect(Object.keys(p.tracks)).toEqual(['KK', 'SN', 'HH', 'OH']);
  });
});

describe('detachFromLibrary', () => {
  const cubanSeed: Pattern = {
    id: 'son-clave-3-2',
    name: 'Son Clave 3-2',
    origin: 'Cuba',
    tradition: 'Son / Afro-Cuban',
    builtIn: true,
    genre: 'folk-dance',
    timeSig: '4/4',
    grouping: [4, 4, 4, 4],
    steps: 16,
    stepUnit: 16,
    bpm: { default: 400, min: 280, max: 520 },
    tracks: { KK: [2, 0, 0, 2, 0, 0, 2, 0, 0, 0, 2, 0, 2, 0, 0, 0] },
    mnemonics: ['pa', '·', '·', 'pa', '·', '·', 'pa', '·', '·', '·', 'pa', '·', 'pa', '·', '·', '·'],
    defaultKit: 'latin',
    region: 'cuba-afrocaribbean',
    country: 'Cuba',
    difficulty: 'beginner',
    tags: ['clave', 'cuba'],
    instruments: ['claves'],
    story: 'The foundational Cuban timeline.',
    sources: ['Peñalosa'],
    relatedIds: ['rumba-clave-3-2'],
    swingable: false,
  };

  it('detaches a built-in library pattern into "New Pattern" and strips cultural provenance', () => {
    const edited = { ...cubanSeed, tracks: { KK: [2, 0, 0, 0, 2, 0, 0, 0, 2, 0, 0, 0, 2, 0, 0, 0] as const as Pattern['tracks']['KK'] } };
    const detached = detachFromLibrary(cubanSeed, edited);
    expect(detached.builtIn).toBe(false);
    expect(detached.id).not.toBe(cubanSeed.id);
    expect(detached.name).toBe('New Pattern');
    expect(detached.origin).toBe('Custom');
    expect(detached.tradition).toBe('user');
    expect(detached.region).toBe('electronic-western');
    expect(detached.country).toBeUndefined();
    expect(detached.story).toBeUndefined();
    expect(detached.sources).toBeUndefined();
    expect(detached.instruments).toBeUndefined();
    expect(detached.mnemonics).toBeUndefined();
    expect(detached.relatedIds).toBeUndefined();
    expect(detached.tags).toEqual(['custom']);
  });

  it('preserves an explicit user rename when detaching from library', () => {
    const renamed = detachFromLibrary(cubanSeed, { ...cubanSeed, name: 'My Clave Remix' });
    expect(renamed.builtIn).toBe(false);
    expect(renamed.name).toBe('My Clave Remix');
    expect(renamed.origin).toBe('Custom');
  });

  it('is a no-op for non-builtIn patterns', () => {
    const custom = createFresh808Pattern('My Groove');
    const updated = { ...custom, steps: 8 };
    expect(detachFromLibrary(custom, updated)).toBe(updated);
  });
});

describe('rescaleSteps', () => {
  it('doubles 4 quarters → 8 eighths → 16 sixteenths while preserving exact beat hits', () => {
    const quarters = [2, 0, 2, 0];
    const eighths = rescaleSteps(quarters, 8, 'double');
    expect(eighths).toEqual([2, 0, 0, 0, 2, 0, 0, 0]);
    const sixteenths = rescaleSteps(eighths, 16, 'double');
    expect(sixteenths).toEqual([2, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0]);
  });

  it('halves 16 sixteenths → 8 eighths → 4 quarters cleanly', () => {
    const sixteenths = [2, 0, 1, 0, 0, 0, 0, 0, 2, 0, 0, 0, 1, 0, 0, 0];
    const eighths = rescaleSteps(sixteenths, 8, 'halve');
    expect(eighths).toEqual([2, 1, 0, 0, 2, 0, 1, 0]);
    const quarters = rescaleSteps(eighths, 4, 'halve');
    expect(quarters).toEqual([2, 0, 2, 1]);
  });
});
