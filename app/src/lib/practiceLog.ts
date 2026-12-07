// Quiet, local-only practice journal stored in localStorage.
// Tracks time practiced today, consecutive practice days, and per-pattern
// cumulative time + highest BPM reached — zero network calls, zero accounts.

import { readStorage, writeStorage } from './storage';

const LOG_KEY = 'bf_practice_log';

export interface PatternPracticeStat {
  name: string;
  seconds: number;
  bestBpm: number;
  lastPlayed: number;
}

export interface PracticeLog {
  days: Record<string, number>;
  patterns: Record<string, PatternPracticeStat>;
}

const EMPTY_LOG: PracticeLog = { days: {}, patterns: {} };

export function dateKey(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function readPracticeLog(): PracticeLog {
  try {
    const raw = readStorage(LOG_KEY);
    if (!raw) return { days: {}, patterns: {} };
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { days: {}, patterns: {} };
    const obj = parsed as Partial<PracticeLog>;
    return {
      days: obj.days && typeof obj.days === 'object' ? { ...obj.days } : {},
      patterns: obj.patterns && typeof obj.patterns === 'object' ? { ...obj.patterns } : {},
    };
  } catch {
    return { ...EMPTY_LOG, days: {}, patterns: {} };
  }
}

export function recordPracticeTick(
  patternId: string,
  patternName: string,
  bpm: number,
  deltaSec: number,
): PracticeLog {
  if (deltaSec <= 0) return readPracticeLog();
  const log = readPracticeLog();
  const today = dateKey();
  log.days[today] = (log.days[today] ?? 0) + deltaSec;

  // Prune day buckets older than 60 days to keep storage tiny.
  const keys = Object.keys(log.days).sort();
  if (keys.length > 60) {
    for (const k of keys.slice(0, keys.length - 60)) delete log.days[k];
  }

  const prev = log.patterns[patternId];
  log.patterns[patternId] = {
    name: patternName,
    seconds: (prev?.seconds ?? 0) + deltaSec,
    bestBpm: Math.max(prev?.bestBpm ?? 0, Math.round(bpm)),
    lastPlayed: Date.now(),
  };

  writeStorage(LOG_KEY, JSON.stringify(log));
  return log;
}

export function todayPracticeSeconds(log: PracticeLog): number {
  return log.days[dateKey()] ?? 0;
}

export function practiceStreakDays(log: PracticeLog): number {
  let streak = 0;
  const cursor = new Date();
  for (let i = 0; i < 60; i++) {
    const k = dateKey(cursor);
    if ((log.days[k] ?? 0) >= 30) {
      streak++;
    } else if (i > 0) {
      break;
    }
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

export function topPracticedPatterns(
  log: PracticeLog,
  limit = 4,
): Array<{ id: string } & PatternPracticeStat> {
  return Object.entries(log.patterns)
    .map(([id, stat]) => ({ id, ...stat }))
    .sort((a, b) => b.seconds - a.seconds)
    .slice(0, limit);
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${rem}s`;
  return `${rem}s`;
}
