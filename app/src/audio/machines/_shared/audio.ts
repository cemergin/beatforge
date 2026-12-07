// Web Audio helpers for machine renderers. Tiny wrappers around
// AudioContext.createX so machine files don't repeat the same boilerplate.

export function createOsc(ctx: AudioContext): OscillatorNode {
  return ctx.createOscillator();
}

export function createGain(ctx: AudioContext): GainNode {
  return ctx.createGain();
}

export function createBiquad(ctx: AudioContext): BiquadFilterNode {
  return ctx.createBiquadFilter();
}

// Shared 2-second white-noise buffer cached per AudioContext so rapid
// snare/hat/clap triggers don't allocate + GC AudioBuffers on every hit.
const noiseBufferCache = new WeakMap<AudioContext, AudioBuffer>();
const NOISE_BUF_SEC = 2.0;

function getNoiseBuffer(ctx: AudioContext): AudioBuffer {
  let buf = noiseBufferCache.get(ctx);
  if (buf) return buf;
  const rate = ctx.sampleRate || 44100;
  const len = Math.ceil(rate * NOISE_BUF_SEC);
  buf = ctx.createBuffer(1, len, rate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  noiseBufferCache.set(ctx, buf);
  return buf;
}

/** White-noise buffer source backed by a per-context cached buffer.
 *  Loops seamlessly and uses a random start offset via `startNoise()`
 *  so consecutive hits never sound phase-locked. */
export function createNoise(ctx: AudioContext, _dur: number): AudioBufferSourceNode {
  void _dur;
  const src = ctx.createBufferSource();
  src.buffer = getNoiseBuffer(ctx);
  src.loop = true;
  return src;
}

/** Start a cached noise source at a random offset within the buffer so
 *  rapid consecutive hits (16th-note hats, snare rolls) sound organic. */
export function startNoise(src: AudioBufferSourceNode, when: number, stopAt: number): void {
  const offset = Math.random() * (NOISE_BUF_SEC * 0.75);
  src.start(when, offset);
  src.stop(stopAt);
}

// Cached soft-clipping tanh curves keyed by quantized drive so every
// voice/preset gets its true drive curve without per-hit allocations.
const softClipCurves = new Map<number, Float32Array<ArrayBuffer>>();

export function createSoftClipper(ctx: AudioContext, drive = 1.6): WaveShaperNode {
  const ws = ctx.createWaveShaper();
  const safeDrive = Math.max(0.1, drive);
  const key = Math.round(safeDrive * 20);
  let curve = softClipCurves.get(key);
  if (!curve) {
    const n = 256;
    curve = new Float32Array(new ArrayBuffer(n * 4));
    const norm = Math.tanh(safeDrive);
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / (n - 1) - 1;
      curve[i] = Math.tanh(x * safeDrive) / norm;
    }
    softClipCurves.set(key, curve);
  }
  ws.curve = curve;
  ws.oversample = '2x';
  return ws;
}

/** Short-burst transient duration shared by clap, crackle, etc.
 *  12 ms is short enough to register as a click but long enough that
 *  band-passed envelopes settle cleanly. */
export const BURST_SEC = 0.012;

/** A 30 Hz highpass — DC-blocker. Use when a renderer's signal path
 *  (e.g., asymmetric WaveShaper) injects DC the amp envelope can't
 *  cancel; otherwise you get a "clunk" on attack/release. */
export function dcBlocker(ctx: AudioContext): BiquadFilterNode {
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 30;
  hp.Q.value = 0.5;
  return hp;
}

/** Standard percussion amp envelope: linear ramp up to peak, then
 *  exponential decay to silence. Returns a configured GainNode that
 *  the caller is responsible for connecting. */
export function ampEnvelope(
  ctx: AudioContext,
  when: number,
  peak: number,
  attackSec: number,
  decaySec: number,
): GainNode {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, when);
  g.gain.linearRampToValueAtTime(peak, when + attackSec);
  g.gain.exponentialRampToValueAtTime(0.0001, when + attackSec + decaySec);
  return g;
}
