// JSON backup export & import for user-saved rhythms and ensembles.
// No account or backend needed — carry your practice library between devices.

import { listSoundKits, listSoundPatterns, saveSoundKit } from './db';
import {
  defaultMetadata,
  loadStudioPattern,
  saveStudioPattern,
  type StudioPattern,
} from '../modules/pattern-store';
import type { SoundKit } from '../patterns/types-sound';

export interface BeatForgeBackup {
  version: 1;
  exportedAt: string;
  patterns: StudioPattern[];
  ensembles: SoundKit[];
}

export async function buildBackupPayload(): Promise<BeatForgeBackup> {
  const [rawPatterns, ensembles] = await Promise.all([
    listSoundPatterns(),
    listSoundKits(),
  ]);
  const patterns: StudioPattern[] = [];
  for (const sp of rawPatterns) {
    const full = await loadStudioPattern(sp.id);
    if (full) patterns.push(full);
  }
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    patterns,
    ensembles,
  };
}

export async function downloadUserBackup(): Promise<{ patterns: number; ensembles: number }> {
  const payload = await buildBackupPayload();
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const date = new Date().toISOString().slice(0, 10);
  const a = document.createElement('a');
  a.href = url;
  a.download = `beatforge-backup-${date}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  return { patterns: payload.patterns.length, ensembles: payload.ensembles.length };
}

export async function importUserBackupFile(
  file: File,
): Promise<{ patterns: number; ensembles: number }> {
  const text = await file.text();
  const parsed: unknown = JSON.parse(text);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Invalid backup file');
  }
  const obj = parsed as Partial<BeatForgeBackup>;
  let patternsCount = 0;
  let ensemblesCount = 0;

  if (Array.isArray(obj.patterns)) {
    for (const raw of obj.patterns) {
      if (!raw || typeof raw !== 'object') continue;
      const p = raw as Partial<StudioPattern>;
      if (typeof p.id !== 'string' || typeof p.name !== 'string' || !Array.isArray(p.sequence) || !Array.isArray(p.channels)) {
        continue;
      }
      const now = Date.now();
      await saveStudioPattern({
        ...defaultMetadata(),
        ...p,
        bpm: typeof p.bpm === 'number' && Number.isFinite(p.bpm) ? p.bpm : 120,
        stepUnit: p.stepUnit === 2 || p.stepUnit === 4 || p.stepUnit === 8 || p.stepUnit === 16 ? p.stepUnit : 16,
        grouping: Array.isArray(p.grouping) && p.grouping.length > 0 ? p.grouping : [4, 4, 4, 4],
        countInBars: typeof p.countInBars === 'number' && Number.isFinite(p.countInBars) ? p.countInBars : 0,
        swing: typeof p.swing === 'number' && Number.isFinite(p.swing) ? p.swing : 0.5,
        strongAmp: typeof p.strongAmp === 'number' && Number.isFinite(p.strongAmp) ? p.strongAmp : 1.0,
        weakAmp: typeof p.weakAmp === 'number' && Number.isFinite(p.weakAmp) ? p.weakAmp : 0.55,
        reverbWet: typeof p.reverbWet === 'number' && Number.isFinite(p.reverbWet) ? p.reverbWet : 0.5,
        reverbSize: typeof p.reverbSize === 'number' && Number.isFinite(p.reverbSize) ? p.reverbSize : 1.8,
        reverbDecay: typeof p.reverbDecay === 'number' && Number.isFinite(p.reverbDecay) ? p.reverbDecay : 2.2,
        delayWet: typeof p.delayWet === 'number' && Number.isFinite(p.delayWet) ? p.delayWet : 0.15,
        delayTime: typeof p.delayTime === 'number' && Number.isFinite(p.delayTime) ? p.delayTime : 0.25,
        delayFeedback: typeof p.delayFeedback === 'number' && Number.isFinite(p.delayFeedback) ? p.delayFeedback : 0.35,
        id: p.id,
        name: p.name,
        sequence: p.sequence,
        channels: p.channels,
        createdAt: typeof p.createdAt === 'number' && Number.isFinite(p.createdAt) ? p.createdAt : now,
        updatedAt: now,
      });
      patternsCount++;
    }
  }

  if (Array.isArray(obj.ensembles)) {
    for (const raw of obj.ensembles) {
      if (!raw || typeof raw !== 'object') continue;
      const k = raw as Partial<SoundKit>;
      if (typeof k.id !== 'string' || typeof k.name !== 'string' || !Array.isArray(k.channels)) {
        continue;
      }
      const now = Date.now();
      await saveSoundKit({
        id: k.id,
        name: k.name,
        channels: k.channels,
        createdAt: typeof k.createdAt === 'number' ? k.createdAt : now,
        updatedAt: now,
      });
      ensemblesCount++;
    }
  }

  return { patterns: patternsCount, ensembles: ensemblesCount };
}
