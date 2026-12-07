// Snare voice machine — 2-osc tonal body + filtered noise.
// Covers 808/909 SN, rim, side-stick, brushed snare.

import { z } from 'zod';
import type { KnobSpec, ModValues, VoiceCtx, VoiceMachine } from '../types';
import { knobValue } from '../types';
import { ampEnvelope, createBiquad, createGain, createNoise, createOsc, startNoise } from '../_shared/audio';

// Note: 5 knobs is the design ceiling. We fold "ratio" into the
// `pitch` axis by making it a function of pitch (legacy 808 used
// pitch=185 + osc2=349 → ratio 1.886; legacy 909 used pitch=220 +
// osc2=380 → ratio 1.727). Single-knob presets nail both:
//   - 808 preset: pitch 185, body ratio derived as ~1.89
//   - 909 preset: pitch 220, body ratio derived as ~1.73
// We pick the ratio by linearly interpolating between (185, 1.886)
// and (220, 1.727) so the user dragging `pitch` walks the same
// formant locus the original units did.
const KNOBS = [
  { id: 'pitch',      label: 'Pitch',       min: 100, max: 500,  default: 185, curve: 'exp', unit: 'Hz' },
  { id: 'snap',       label: 'Snap',        min: 200, max: 8000, default: 1800, curve: 'exp', unit: 'Hz' },
  { id: 'decay',      label: 'Decay',       min: 30,  max: 800,  default: 150, curve: 'exp', unit: 'ms' },
  { id: 'tone',       label: 'Tone',        min: 0,   max: 1,    default: 0.5, curve: 'lin', unit: '%' },
  { id: 'noiseDecay', label: 'Noise Decay', min: 30,  max: 600,  default: 150, curve: 'exp', unit: 'ms' },
] as const satisfies readonly KnobSpec[];

const SnareConfigSchema = z.object({
  archetype:  z.literal('snare'),
  pitch:      z.number().min(KNOBS[0].min).max(KNOBS[0].max),
  snap:       z.number().min(KNOBS[1].min).max(KNOBS[1].max),
  decay:      z.number().min(KNOBS[2].min).max(KNOBS[2].max),
  tone:       z.number().min(KNOBS[3].min).max(KNOBS[3].max),
  noiseDecay: z.number().min(KNOBS[4].min).max(KNOBS[4].max),
});

/** Body-osc ratio curve. Anchors:
 *  - pitch 185 → ratio 1.886 (legacy 808 absolute: 185, 349)
 *  - pitch 220 → ratio 1.727 (legacy 909 absolute: 220, 380)
 *  Linear interpolate / extrapolate; clamped to [1.5, 2.1]. */
function bodyRatio(pitch: number): number {
  const t = (pitch - 185) / (220 - 185);
  const r = 1.886 + t * (1.727 - 1.886);
  return Math.max(1.5, Math.min(2.1, r));
}

export type SnareConfig = z.infer<typeof SnareConfigSchema>;

const DEFAULTS: SnareConfig = {
  archetype: 'snare',
  pitch: 200, snap: 1800, decay: 150, tone: 0.5, noiseDecay: 150,
};

export const SNARE_PRESETS: Record<string, Partial<SnareConfig>> = {
  '808':  { pitch: 185, snap: 1800, decay: 120, tone: 0.45, noiseDecay: 150 },
  '909':  { pitch: 220, snap: 2400, decay: 130, tone: 0.55, noiseDecay: 130 },
  '707':  { pitch: 195, snap: 1900, decay: 100, tone: 0.5,  noiseDecay: 90 },
  '606':  { pitch: 240, snap: 3400, decay: 75,  tone: 0.68, noiseDecay: 105 },
  cr78:   { pitch: 170, snap: 1450, decay: 90,  tone: 0.38, noiseDecay: 110 },
  brute:  { pitch: 215, snap: 2900, decay: 140, tone: 0.72, noiseDecay: 165 },
  lofi:   { pitch: 165, snap: 1250, decay: 150, tone: 0.35, noiseDecay: 140 },
  rim:    { pitch: 320, snap: 5000, decay: 60,  tone: 0.85, noiseDecay: 40 },
  brush:  { pitch: 180, snap: 1200, decay: 200, tone: 0.2,  noiseDecay: 250 },
  // World — slap/edge tones from frame & barrel drums.
  tek:    { pitch: 360, snap: 3800, decay: 80,  tone: 0.7,  noiseDecay: 60 },
  dayan:  { pitch: 280, snap: 2200, decay: 150, tone: 0.4,  noiseDecay: 100 },
  caixa:  { pitch: 210, snap: 2600, decay: 90,  tone: 0.5,  noiseDecay: 110 },
  frame:  { pitch: 250, snap: 1500, decay: 130, tone: 0.3,  noiseDecay: 180 },
};

export const Snare: VoiceMachine<SnareConfig> = {
  id: 'snare',
  label: 'Snare',
  category: 'voice',
  knobs: KNOBS,
  defaults: DEFAULTS,
  schema: SnareConfigSchema,
  presets: SNARE_PRESETS,

  render(cfg: SnareConfig, vc: VoiceCtx, when: number, amp: number, mod?: ModValues): void {
    const { ctx, destination } = vc;

    const pitch      = knobValue(cfg, 'pitch', mod);
    const snap       = knobValue(cfg, 'snap', mod);
    const decay      = knobValue(cfg, 'decay', mod) / 1000;
    const tone       = knobValue(cfg, 'tone', mod);
    const noiseDecay = knobValue(cfg, 'noiseDecay', mod) / 1000;

    // Tonal body: 2 detuned membrane modes with fast downward pitch-drop
    // (real drumheads stretch at impact and relax to fundamental).
    const ratio = bodyRatio(pitch);
    const o1 = createOsc(ctx);
    o1.type = 'triangle';
    o1.frequency.setValueAtTime(pitch * 1.45, when);
    o1.frequency.exponentialRampToValueAtTime(Math.max(20, pitch), when + 0.018);

    const o2 = createOsc(ctx);
    o2.type = 'sine';
    o2.frequency.setValueAtTime(pitch * ratio * 1.35, when);
    o2.frequency.exponentialRampToValueAtTime(Math.max(20, pitch * ratio), when + 0.015);

    const oscEnv = ampEnvelope(ctx, when, amp * 0.55 * (1 - tone * 0.75), 0.0015, decay * 0.65);
    o1.connect(oscEnv);
    o2.connect(oscEnv);
    oscEnv.connect(destination);
    o1.start(when);
    o2.start(when);
    o1.stop(when + decay + 0.05);
    o2.stop(when + decay + 0.05);

    // Snare wires: HP→BP filtered cached noise with random offset +
    // crisp 2 ms stick-crack attack so rolls stay punchy and organic.
    const noise = createNoise(ctx, noiseDecay + 0.05);
    const hp = createBiquad(ctx);
    hp.type = 'highpass';
    hp.frequency.value = 650;
    const filt = createBiquad(ctx);
    filt.type = 'bandpass';
    filt.frequency.value = snap;
    filt.Q.value = 0.75;
    const noiseEnv = createGain(ctx);
    noiseEnv.gain.setValueAtTime(0, when);
    noiseEnv.gain.linearRampToValueAtTime(amp * 0.85 * Math.max(0.15, tone), when + 0.0015);
    noiseEnv.gain.exponentialRampToValueAtTime(0.0001, when + noiseDecay);
    noise.connect(hp);
    hp.connect(filt);
    filt.connect(noiseEnv);
    noiseEnv.connect(destination);
    startNoise(noise, when, when + noiseDecay + 0.02);
  },
};
