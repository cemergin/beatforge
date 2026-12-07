// Lazy-loaded CC0 / open-source one-shot sample bank.
// Sources verified WAVs from TidalCycles Dirt-Samples via jsDelivr CDN
// (CORS-enabled, cached permanently offline by Workbox CacheFirst once played).

const DIRT_BASE = 'https://cdn.jsdelivr.net/gh/tidalcycles/Dirt-Samples@master';

export const SAMPLE_IDS = [
  // Gretsch Acoustic Kit
  'acKick', 'acSnare', 'acHat', 'acOpenHat', 'acClap',
  // Real Recorded Tabla
  'tablaBayan', 'tablaDayan', 'tablaTe', 'tablaDhin', 'tablaFlick',
  // Real East Asian Percussion (Taiko, Shime, Hyoshigi, Ohkawa)
  'taiko', 'shime', 'hyoshigi', 'ohkawaOpen', 'ohkawaMute',
] as const;

export type SampleId = typeof SAMPLE_IDS[number];

export const SAMPLE_URLS: Record<SampleId, string> = {
  acKick:     `${DIRT_BASE}/gretsch/013_kick.wav`,
  acSnare:    `${DIRT_BASE}/gretsch/020_snare.wav`,
  acHat:      `${DIRT_BASE}/gretsch/004_closedhat.wav`,
  acOpenHat:  `${DIRT_BASE}/gretsch/017_openhat.wav`,
  acClap:     `${DIRT_BASE}/realclaps/1.wav`,
  tablaBayan: `${DIRT_BASE}/tabla/000_bass_flick1.wav`,
  tablaDayan: `${DIRT_BASE}/tabla/009_hi_hit1.wav`,
  tablaTe:    `${DIRT_BASE}/tabla/003_dead_hit1.wav`,
  tablaDhin:  `${DIRT_BASE}/tabla/006_d_sharp_hit.wav`,
  tablaFlick: `${DIRT_BASE}/tabla/007_hi_flick1.wav`,
  taiko:      `${DIRT_BASE}/east/006_taiko_1.wav`,
  shime:      `${DIRT_BASE}/east/003_shime_hi.wav`,
  hyoshigi:   `${DIRT_BASE}/east/000_nipon_wood_block.wav`,
  ohkawaOpen: `${DIRT_BASE}/east/002_ohkawa_open.wav`,
  ohkawaMute: `${DIRT_BASE}/east/001_ohkawa_mute.wav`,
};

// Per-AudioContext decoded buffer cache, in-flight deduplication, and
// failure backoff so offline playback doesn't spam fetch() on every hit.
const bufferCache = new WeakMap<AudioContext, Map<SampleId, AudioBuffer>>();
const inFlight = new WeakMap<AudioContext, Map<SampleId, Promise<AudioBuffer | null>>>();
const failedAt = new WeakMap<AudioContext, Map<SampleId, number>>();
const RETRY_COOLDOWN_MS = 30_000;

function getMap<T>(wm: WeakMap<AudioContext, Map<SampleId, T>>, ctx: AudioContext): Map<SampleId, T> {
  let m = wm.get(ctx);
  if (!m) {
    m = new Map();
    wm.set(ctx, m);
  }
  return m;
}

/** Kick off an async fetch + decode for a sample if not already cached.
 *  Safe to call repeatedly; deduplicates concurrent fetches and backs off
 *  after network errors so offline play stays quiet and allocation-free. */
export function loadSampleBuffer(ctx: AudioContext, id: SampleId): Promise<AudioBuffer | null> {
  const cached = getMap(bufferCache, ctx).get(id);
  if (cached) return Promise.resolve(cached);

  const pendingMap = getMap(inFlight, ctx);
  const existing = pendingMap.get(id);
  if (existing) return existing;

  const failMap = getMap(failedAt, ctx);
  const lastFail = failMap.get(id);
  if (lastFail !== undefined && Date.now() - lastFail < RETRY_COOLDOWN_MS) {
    return Promise.resolve(null);
  }

  const url = SAMPLE_URLS[id];
  if (!url || typeof fetch !== 'function') return Promise.resolve(null);

  const p = fetch(url)
    .then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.arrayBuffer();
    })
    .then((ab) => ctx.decodeAudioData(ab))
    .then((buf) => {
      getMap(bufferCache, ctx).set(id, buf);
      failMap.delete(id);
      pendingMap.delete(id);
      return buf;
    })
    .catch(() => {
      failMap.set(id, Date.now());
      pendingMap.delete(id);
      return null;
    });

  pendingMap.set(id, p);
  return p;
}

/** Synchronous lookup for the audio scheduler. Returns the decoded buffer
 *  if ready, or triggers a lazy background load and returns null. */
export function getSampleBuffer(ctx: AudioContext, id: SampleId): AudioBuffer | null {
  const cached = getMap(bufferCache, ctx).get(id);
  if (cached) return cached;
  void loadSampleBuffer(ctx, id);
  return null;
}

/** Warm up a batch of sample IDs (e.g. when a user selects an Acoustic kit). */
export function preloadSamples(ctx: AudioContext, ids: readonly SampleId[]): void {
  for (const id of ids) void loadSampleBuffer(ctx, id);
}
