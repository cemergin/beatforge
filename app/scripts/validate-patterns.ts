#!/usr/bin/env bun
// CI / PR gate: validates the mathematical & structural integrity of every
// seed pattern JSON in app/src/patterns/seed/*.json.
//
// Checks:
//   1. Zod PatternSchema conformance + unique IDs
//   2. Time-signature syntax (N/D with D ∈ {2, 4, 8, 16})
//   3. Exact fractional bar-length identity: steps * D === N * stepUnit
//      (proves steps / stepUnit === timeSig with zero float drift)
//   4. Grouping sum & time-signature fit: sum(grouping) === steps and
//      sum(grouping) * D === N * stepUnit
//   5. Track lengths: every non-poly track has length === steps; every
//      poly track has positive integer subdivisions/cycle and non-empty pattern
//   6. At least one accented hit (velocity >= 2) so no pattern is silent
//   7. Mnemonics length matches steps; grooveOffsets stay within [-0.45, 0.45]
//   8. BPM bounds: min <= default <= max, and quarter-note BPM in [20, 360]
//   9. Reference integrity: region in REGION_BY_ID, every relatedId exists,
//      and every RHYTHM_LINEAGES node ID exists.

import fs from 'node:fs';
import path from 'node:path';
import { PatternSchema } from '../src/patterns/schema';
import { trackMeta, type Pattern, type Velocity } from '../src/patterns/types';
import { REGION_BY_ID } from '../src/modes/Library/regions';
import { RHYTHM_LINEAGES } from '../src/modes/Library/lineages';

const SEED_DIR = path.resolve(import.meta.dir, '../src/patterns/seed');
const VALID_DENOMS = new Set([2, 4, 8, 16]);

interface Failure {
  file: string;
  id: string;
  rule: string;
  detail: string;
}

const files = fs.readdirSync(SEED_DIR).filter((f) => f.endsWith('.json')).sort();
const records: Array<{ file: string; raw: unknown }> = [];
const failures: Failure[] = [];

for (const file of files) {
  const full = path.join(SEED_DIR, file);
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(full, 'utf8'));
  } catch (err) {
    failures.push({ file, id: '<file>', rule: 'json', detail: String(err) });
    continue;
  }
  if (!Array.isArray(parsed)) {
    failures.push({ file, id: '<file>', rule: 'json', detail: 'Root value must be a JSON array' });
    continue;
  }
  for (const raw of parsed) records.push({ file, raw });
}

if (records.length < 500) {
  failures.push({
    file: '<corpus>',
    id: '<count>',
    rule: 'corpus-size',
    detail: `Expected >= 500 patterns, found ${records.length}`,
  });
}

const idToFile = new Map<string, string>();
const validPatterns: Array<{ file: string; p: Pattern }> = [];

for (const { file, raw } of records) {
  const tentativeId = (raw && typeof raw === 'object' && 'id' in raw && typeof (raw as { id?: unknown }).id === 'string')
    ? (raw as { id: string }).id
    : '<unknown>';

  const schemaRes = PatternSchema.safeParse(raw);
  if (!schemaRes.success) {
    const detail = schemaRes.error.issues
      .map((i) => `${i.path.join('.') || '<root>'}: ${i.message}`)
      .join('; ');
    failures.push({ file, id: tentativeId, rule: 'schema', detail });
    continue;
  }

  const p = schemaRes.data;
  validPatterns.push({ file, p });

  // 1. Unique ID
  const prior = idToFile.get(p.id);
  if (prior) {
    failures.push({ file, id: p.id, rule: 'unique-id', detail: `Duplicate ID (also in ${prior})` });
  } else {
    idToFile.set(p.id, file);
  }

  // 2 & 3. Time-signature math: steps / stepUnit === N / D
  const sigMatch = /^(\d+)\/(\d+)$/.exec(p.timeSig);
  if (!sigMatch) {
    failures.push({ file, id: p.id, rule: 'time-sig-format', detail: `Invalid timeSig "${p.timeSig}"` });
  } else {
    const num = Number(sigMatch[1]);
    const den = Number(sigMatch[2]);
    if (num <= 0 || !VALID_DENOMS.has(den)) {
      failures.push({
        file, id: p.id, rule: 'time-sig-denom',
        detail: `timeSig "${p.timeSig}" has invalid numerator/denominator`,
      });
    } else if (p.steps * den !== num * p.stepUnit) {
      failures.push({
        file, id: p.id, rule: 'time-sig-math',
        detail: `timeSig=${p.timeSig} (${num}/${den}) does not match steps=${p.steps} / stepUnit=${p.stepUnit}`,
      });
    }
    const groupSum = p.grouping.reduce((a, b) => a + b, 0);
    if (groupSum !== p.steps) {
      failures.push({
        file, id: p.id, rule: 'grouping-sum',
        detail: `grouping=[${p.grouping.join('+')}] sums to ${groupSum}, expected steps=${p.steps}`,
      });
    } else if (groupSum * den !== num * p.stepUnit) {
      failures.push({
        file, id: p.id, rule: 'grouping-fits-timesig',
        detail: `grouping=[${p.grouping.join('+')}] (${groupSum}/${p.stepUnit}) does not fit timeSig ${p.timeSig}`,
      });
    }
  }

  // 5 & 6. Track math + non-silent check
  let anyAccent = false;
  for (const [voice, tr] of Object.entries(p.tracks)) {
    if (!tr) continue;
    const meta = trackMeta(tr, p.steps);
    if (Array.isArray(tr)) {
      if (tr.length !== p.steps) {
        failures.push({
          file, id: p.id, rule: 'track-length',
          detail: `track ${voice} has ${tr.length} steps, expected ${p.steps}`,
        });
      }
    } else {
      if (!Number.isInteger(meta.subdivisions) || meta.subdivisions <= 0) {
        failures.push({
          file, id: p.id, rule: 'poly-subdivisions',
          detail: `track ${voice} has invalid subdivisions=${meta.subdivisions}`,
        });
      }
      if (!Number.isInteger(meta.cycle) || meta.cycle <= 0) {
        failures.push({
          file, id: p.id, rule: 'poly-cycle',
          detail: `track ${voice} has invalid cycle=${meta.cycle}`,
        });
      }
      if (!p.poly && meta.pattern.length !== p.steps) {
        failures.push({
          file, id: p.id, rule: 'track-length',
          detail: `non-poly track ${voice} has ${meta.pattern.length} steps, expected ${p.steps}`,
        });
      }
    }
    if (meta.pattern.some((v: Velocity) => v >= 2)) anyAccent = true;
  }
  if (!anyAccent) {
    failures.push({ file, id: p.id, rule: 'non-silent', detail: 'No accented hit (vel=2) in any track' });
  }

  // 7. Mnemonics & grooveOffsets
  if (p.mnemonics && p.mnemonics.length !== p.steps) {
    failures.push({
      file, id: p.id, rule: 'mnemonics-length',
      detail: `mnemonics has ${p.mnemonics.length} entries, expected steps=${p.steps}`,
    });
  }
  if (p.grooveOffsets) {
    for (const off of p.grooveOffsets) {
      if (!Number.isFinite(off) || off < -0.45 || off > 0.45) {
        failures.push({
          file, id: p.id, rule: 'groove-offsets',
          detail: `grooveOffset ${off} outside [-0.45, 0.45]`,
        });
      }
    }
  }

  // 8. BPM range & quarter-note BPM sanity
  if (!(p.bpm.min <= p.bpm.default && p.bpm.default <= p.bpm.max)) {
    failures.push({
      file, id: p.id, rule: 'bpm-range',
      detail: `min=${p.bpm.min}, default=${p.bpm.default}, max=${p.bpm.max}`,
    });
  }
  const quarterBpm = (p.bpm.default * 4) / p.stepUnit;
  if (quarterBpm < 20 || quarterBpm > 360) {
    failures.push({
      file, id: p.id, rule: 'bpm-sanity',
      detail: `quarter-note BPM=${quarterBpm.toFixed(1)} (raw=${p.bpm.default}, stepUnit=${p.stepUnit}) outside [20, 360]`,
    });
  }

  // 9a. Region exists in Library Atlas
  if (!REGION_BY_ID[p.region]) {
    failures.push({
      file, id: p.id, rule: 'region-exists',
      detail: `region "${p.region}" is not registered in REGION_BY_ID`,
    });
  }
}

// 9b. Cross-pattern references (relatedIds + RHYTHM_LINEAGES)
for (const { file, p } of validPatterns) {
  for (const rid of p.relatedIds ?? []) {
    if (!idToFile.has(rid)) {
      failures.push({
        file, id: p.id, rule: 'related-id',
        detail: `relatedIds references missing pattern "${rid}"`,
      });
    }
  }
}

for (const lin of RHYTHM_LINEAGES) {
  for (const node of lin.chain) {
    if (!idToFile.has(node.id)) {
      failures.push({
        file: 'lineages.ts', id: lin.id, rule: 'lineage-id',
        detail: `lineage "${lin.id}" references missing pattern "${node.id}"`,
      });
    }
  }
}

if (failures.length > 0) {
  console.error(`\n✗ Pattern math validation FAILED with ${failures.length} issue(s):\n`);
  for (const f of failures) {
    console.error(`  [${f.rule}] ${f.file} :: ${f.id} — ${f.detail}`);
  }
  console.error('');
  process.exit(1);
}

console.log(
  `✓ Pattern math validation passed: ${validPatterns.length} patterns across ${files.length} seed files (timeSig, groupings, tracks, BPM, mnemonics, regions & links all valid).`,
);
