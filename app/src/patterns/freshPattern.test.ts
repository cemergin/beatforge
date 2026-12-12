import { describe, expect, it } from 'vitest';
import { createFresh808Pattern, rescaleSteps } from './freshPattern';
import { PatternSchema } from './schema';

describe('createFresh808Pattern', () => {
  it('builds a schema-valid 4-channel 4/4 quarter-note TR-808 starter', () => {
    const p = createFresh808Pattern('My Groove');
    expect(PatternSchema.safeParse(p).success).toBe(true);
    expect(p.timeSig).toBe('4/4');
    expect(p.steps).toBe(4);
    expect(p.stepUnit).toBe(4);
    expect(p.grouping).toEqual([1, 1, 1, 1]);
    expect(p.defaultKit).toBe('808');
    expect(Object.keys(p.tracks)).toEqual(['KK', 'SN', 'HH', 'OH']);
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
