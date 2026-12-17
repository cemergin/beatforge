// Pattern schema. v1 keeps the 5-voice closed set.
// New kits (727/frameDrum/tabla/gamelan) ship as part of batch 1.

export type VoiceId = 'KK' | 'SN' | 'HH' | 'OH' | 'CP';

/** Step subdivision denominator. The valid set is fixed by the
 *  schema invariant on every Pattern; out-of-set values are corrupt
 *  data and should be rejected at the boundary, not laundered into
 *  the literal union via a cast. */
export type StepUnit = 2 | 4 | 8 | 16;
const STEP_UNITS: readonly StepUnit[] = [2, 4, 8, 16] as const;
export function parseStepUnit(n: number): StepUnit | null {
  return (STEP_UNITS as readonly number[]).includes(n) ? (n as StepUnit) : null;
}
export type Velocity = 0 | 1 | 2;   // 0 = off, 1 = ghost, 2 = accent

export type KitId =
  | '808' | '909' | '707' | '727' | '606' | 'cr78'
  | 'volca' | 'brute' | 'liven' | 'elektron' | 'plaits'
  | 'frameDrum' | 'tabla' | 'gamelan' | 'congas' | 'latin'
  | 'acoustic' | 'realTabla' | 'realEast';

// Single source of truth for kit + voice enumerations. Adding a new
// kit or voice means updating the union above AND this list — TS will
// flag drift via the `satisfies readonly KitId[]` constraint.
export const ALL_KITS = [
  '808', '909', '707', '727', '606', 'cr78',
  'volca', 'brute', 'liven', 'elektron', 'plaits',
  'frameDrum', 'tabla', 'gamelan', 'congas', 'latin',
  'acoustic', 'realTabla', 'realEast',
] as const satisfies readonly KitId[];

/** Human-friendly display label per KitId. */
export const KIT_LABELS: Record<KitId, string> = {
  '808': '808',
  '909': '909',
  '707': '707',
  '727': '727',
  '606': '606',
  cr78: 'CR-78',
  volca: 'Volca',
  brute: 'Brute',
  liven: 'Lofi-12',
  elektron: 'Cycles FM',
  plaits: 'Plaits',
  frameDrum: 'Frame',
  tabla: 'Tabla',
  gamelan: 'Gamelan',
  congas: 'Congas',
  latin: 'Latin',
  acoustic: 'Gretsch',
  realTabla: 'Real Tabla',
  realEast: 'Taiko',
};

/** Tooltip inspiration notes per KitId. */
export const KIT_TITLES: Record<KitId, string> = {
  '808': 'Roland TR-808 / Behringer RD-8 — deep sub analog',
  '909': 'Roland TR-909 / Behringer RD-9 — punchy house/techno',
  '707': 'Roland TR-707 — crisp 80s digital-style',
  '727': 'Roland TR-727 — Latin electronic percussion',
  '606': 'Roland TR-606 / Behringer RD-6 — razor metallic analog',
  cr78: 'Roland CR-78 / Behringer RD-78 — warm vintage 1978',
  volca: 'Korg Volca Drum — wavefolded & resonant DSP',
  brute: 'Arturia DrumBrute Impact — aggressive overdriven analog',
  liven: 'Sonicware LIVEN Lofi-12 — dusty 12-bit crushed grooves',
  elektron: 'Elektron Model:Cycles / Digitone — sculpted FM drums',
  plaits: 'Mutable Instruments Plaits / Elements — physical-modeling drums & modal resonator',
  frameDrum: 'Frame drum, darbuka & riq (synthesized)',
  tabla: 'North Indian bayan & dayan (synthesized)',
  gamelan: 'Indonesian bronze gongs & metallophones (synthesized)',
  congas: 'Afro-Cuban congas, djembe & bongo (synthesized)',
  latin: 'Claves, woodblock, agogo & maraca (synthesized)',
  acoustic: 'Recorded Gretsch acoustic drum kit + real claps (CC0 Dirt-Samples, cached offline)',
  realTabla: 'Recorded acoustic Indian tabla (CC0 Dirt-Samples, cached offline)',
  realEast: 'Recorded Taiko, Shime-daiko, Hyoshigi & Ohkawa (CC0 Dirt-Samples, cached offline)',
};

export const KIT_GROUPS: ReadonlyArray<{ label: string; kits: readonly KitId[] }> = [
  { label: 'Classic',      kits: ['808', '909', '707', '727', '606', 'cr78'] },
  { label: 'Synth',        kits: ['plaits', 'volca', 'brute', 'liven', 'elektron'] },
  { label: 'Real Samples', kits: ['acoustic', 'realTabla', 'realEast'] },
  { label: 'World Synth',  kits: ['frameDrum', 'tabla', 'gamelan', 'congas', 'latin'] },
];

export const ALL_VOICES = ['KK', 'SN', 'HH', 'OH', 'CP'] as const satisfies readonly VoiceId[];

/** Type-safe Object.keys over a Partial<Record<VoiceId, ...>>. Replaces
 *  the `Object.keys(record) as VoiceId[]` cast pattern that bypasses
 *  runtime safety. */
export function voiceKeys<T>(record: Partial<Record<VoiceId, T>>): VoiceId[] {
  return Object.keys(record).filter((k): k is VoiceId =>
    (ALL_VOICES as readonly string[]).includes(k),
  );
}

export type RegionId =
  | 'turkey-ottoman'
  | 'arabic-swana'
  | 'persia'
  | 'india'
  | 'west-africa'
  | 'modern-african'             // Afropop / highlife / soukous / makossa / gqom / kwaito
  | 'north-east-african'         // Gnawa / Ethiopian / Somali / Sufi
  | 'cuba-afrocaribbean'
  | 'brazil'
  | 'andean-south-america'
  | 'caribbean'
  | 'balkans'
  | 'iberia-flamenco'
  | 'caucasus-mediterranean'     // Georgia / Armenia / Crete / Sicily / Sufi dhikr
  | 'gamelan-southeast-asia'
  | 'east-asia'
  | 'central-asian-pacific'      // Uzbek / Uyghur / Afghan / Polynesian / Aboriginal
  | 'celtic-europe'
  | 'electronic-western'
  | 'global-electronic'          // Funkot / budots / vinahouse / baile-funk / drill
  | 'underground-electronic'     // Mahraganat / dabke-electronic / guaracha / hardbass
  | 'internet-born'              // Vaporwave / lo-fi hip-hop / hyperpop / drift-phonk
  | 'exercise';                  // polyrhythm exercises, not regional

export type Genre =
  | 'folk-dance'
  | 'classical'
  | 'devotional'
  | 'popular'
  | 'electronic'
  | 'hip-hop'
  | 'jazz'
  | 'ceremonial'
  | 'exercise';

export type Difficulty = 'beginner' | 'intermediate' | 'advanced';

// Track encoding supports per-track subdivisions for polyrhythm (spec §4.5).
// - Velocity[] shorthand → subdivisions = pattern.steps, cycle = pattern.length
// - Full form → explicit subdivisions (equal steps per bar), cycle (wrap length)
export type Track =
  | Velocity[]
  | {
      pattern: Velocity[];
      subdivisions?: number;
      cycle?: number;
    };

export interface Pattern {
  // Identity
  id: string;
  name: string;
  origin: string;
  tradition: string;
  genre: Genre;
  /** True for BeatForge's curated built-in library rhythms (stamped at seed
   *  load). Automatically cleared when the user edits a library pattern so
   *  it detaches into a fresh custom pattern with no stale origin/region. */
  builtIn?: boolean;

  // Rhythmic shape
  timeSig: string;
  grouping: number[];
  steps: number;
  stepUnit: StepUnit;
  poly?: boolean;

  // Tempo
  bpm: { default: number; min: number; max: number };

  // Content
  tracks: Partial<Record<VoiceId, Track>>;
  /** Optional per-step oral mnemonics (Hindustani bols, Carnatic konnakol,
   *  Ottoman/Arabic düm-tek, Japanese shōga, Korean gu-eum, Flamenco compás,
   *  Javanese colotomic markers). Length matches `steps` when present. */
  mnemonics?: string[];

  // Kit
  defaultKit: KitId;

  // Discoverability
  region: RegionId;
  country?: string;
  difficulty: Difficulty;
  tags: string[];
  instruments?: string[];
  swingable: boolean;
  // Natural swing amount for this rhythm — 0.5 = straight, 0.67 = triplet
  // shuffle, anywhere in between captures "slightly behind the beat"
  // feels. Practice Mode hydrates the swing slider from this on load.
  swingDefault?: number;
  /** Optional under-the-hood per-step microtiming offsets in fractions of
   *  a step (e.g. [-0.10, +0.12]), cycled across the bar for non-isochronous
   *  grooves like Brazilian samba, Dilla drag, Malian jembe, or Viennese waltz.
   *  Intentionally invisible in the UI to keep BeatForge uncluttered. */
  grooveOffsets?: number[];
  relatedIds?: string[];

  // Narrative
  story?: string;
  sources?: string[];

  // Reserved for v2+ (Drum Synth era) — unused in v1
  customVoices?: Record<string, { synth: string; params: object }>;
}

// Helper — resolves a Track into its normalized form.
export interface TrackMeta {
  subdivisions: number;
  cycle: number;
  pattern: Velocity[];
}

export function trackMeta(track: Track, defaultSubdivisions: number): TrackMeta {
  if (Array.isArray(track)) {
    return {
      subdivisions: defaultSubdivisions,
      cycle: track.length,
      pattern: track,
    };
  }
  return {
    subdivisions: track.subdivisions ?? defaultSubdivisions,
    cycle: track.cycle ?? track.pattern.length,
    pattern: track.pattern,
  };
}

/** True when this pattern is one of BeatForge's curated built-in Library rhythms. */
export function isBuiltInPattern(p: Pattern): boolean {
  return p.builtIn === true;
}

/** True when this pattern is a user-saved pattern persisted in IndexedDB. */
export function isSavedUserPattern(p: Pattern): boolean {
  return (p as Pattern & { user?: boolean }).user === true;
}

export type PatternSourceKind = 'library' | 'saved' | 'custom';

/** Classify any pattern cleanly into Library, Saved (user), or Custom (unsaved). */
export function patternSourceKind(p: Pattern): PatternSourceKind {
  if (isBuiltInPattern(p)) return 'library';
  if (isSavedUserPattern(p)) return 'saved';
  return 'custom';
}
