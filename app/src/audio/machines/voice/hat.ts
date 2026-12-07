// Hi-hat voice machine — filtered noise + envelope.
// Covers closed/open hats, shaker, sizzle ride, pedal hat. The
// `character` discrete selector picks between HP-only (cymbal-ish)
// and HP→BP cascade (more focused metallic edge).

import { z } from 'zod';
import type { DiscreteSpec, KnobSpec, ModValues, VoiceCtx, VoiceMachine } from '../types';
import { knobValue } from '../types';
import { ampEnvelope, createBiquad, createGain, createNoise, createOsc, startNoise } from '../_shared/audio';

// Classic TR-808 6-oscillator inharmonic square-wave bank frequencies (Hz).
// Summing these 6 mutually non-harmonic squares produces the dense metallic
// sidebands of real cymbals & 808/909 hi-hats instead of flat white hiss.
const METALLIC_RATIOS = [205.3, 304.4, 369.6, 522.7, 540.0, 800.0] as const;

const KNOBS = [
  { id: 'cutoff', label: 'Cutoff', min: 1000, max: 16000, default: 7000, curve: 'exp', unit: 'Hz' },
  { id: 'q',      label: 'Q',      min: 0.1,  max: 10,    default: 0.7,  curve: 'lin', unit: '' },
  { id: 'decay',  label: 'Decay',  min: 10,   max: 600,   default: 50,   curve: 'exp', unit: 'ms' },
  { id: 'pitch',  label: 'Pitch',  min: 0,    max: 1,     default: 0.4,  curve: 'lin', unit: '%' },
] as const satisfies readonly KnobSpec[];

const DISCRETE = [
  { id: 'character', label: 'Character', options: ['hp', 'bp'] as const, default: 'hp' as const },
] as const satisfies readonly DiscreteSpec[];

const HatConfigSchema = z.object({
  archetype: z.literal('hat'),
  cutoff:    z.number().min(KNOBS[0].min).max(KNOBS[0].max),
  q:         z.number().min(KNOBS[1].min).max(KNOBS[1].max),
  decay:     z.number().min(KNOBS[2].min).max(KNOBS[2].max),
  pitch:     z.number().min(KNOBS[3].min).max(KNOBS[3].max),
  character: z.enum(['hp', 'bp']),
});

export type HatConfig = z.infer<typeof HatConfigSchema>;

// Legacy 808/909/707 closed/open hats were always HP→BP cascade with
// HP=7kHz and BP center=10kHz. Presets default to `bp` to match.
// `hp`-only is the cleaner "swept noise" character — useful for
// shakers, less for cymbal-derived sounds.
const DEFAULTS: HatConfig = {
  archetype: 'hat',
  cutoff: 7000, q: 0.7, decay: 50, pitch: 0.75, character: 'bp',
};

export const HAT_PRESETS: Record<string, Partial<HatConfig>> = {
  closed:     { cutoff: 7000, q: 0.7,  decay: 50,  pitch: 0.75, character: 'bp' },
  open:       { cutoff: 7000, q: 0.7,  decay: 320, pitch: 0.75, character: 'bp' },
  '808closed':{ cutoff: 6400, q: 0.8,  decay: 48,  pitch: 0.62, character: 'bp' },
  '808open':  { cutoff: 6400, q: 0.75, decay: 380, pitch: 0.62, character: 'bp' },
  '909closed':{ cutoff: 8200, q: 0.65, decay: 42,  pitch: 0.86, character: 'bp' },
  '909open':  { cutoff: 8200, q: 0.65, decay: 300, pitch: 0.86, character: 'bp' },
  '707closed':{ cutoff: 7400, q: 0.9,  decay: 55,  pitch: 0.72, character: 'bp' },
  '707open':  { cutoff: 7400, q: 0.85, decay: 260, pitch: 0.72, character: 'bp' },
  '606closed':{ cutoff: 9200, q: 1.1,  decay: 38,  pitch: 0.94, character: 'bp' },
  '606open':  { cutoff: 9000, q: 1.0,  decay: 290, pitch: 0.94, character: 'bp' },
  cr78:       { cutoff: 5800, q: 0.9,  decay: 65,  pitch: 0.5,  character: 'bp' },
  brute:      { cutoff: 7800, q: 1.25, decay: 46,  pitch: 0.82, character: 'bp' },
  lofi:       { cutoff: 4200, q: 0.6,  decay: 70,  pitch: 0.35, character: 'hp' },
  pedal:      { cutoff: 5500, q: 0.6,  decay: 80,  pitch: 0.6,  character: 'bp' },
  ride:       { cutoff: 9000, q: 0.5,  decay: 600, pitch: 0.85, character: 'bp' },
  shaker:     { cutoff: 4500, q: 0.4,  decay: 120, pitch: 0.2,  character: 'hp' },
  sizzle:     { cutoff: 8500, q: 0.6,  decay: 240, pitch: 0.9,  character: 'bp' },
  // World — frame & gourd shakers / jingles.
  riq:        { cutoff: 6500, q: 1.2,  decay: 220, pitch: 0.8,  character: 'bp' },
  caxixi:     { cutoff: 3800, q: 0.6,  decay: 90,  pitch: 0.15, character: 'hp' },
  maraca:     { cutoff: 5200, q: 0.5,  decay: 130, pitch: 0.25, character: 'hp' },
};

export const Hat: VoiceMachine<HatConfig> = {
  id: 'hat',
  label: 'Hi-hat',
  category: 'voice',
  knobs: KNOBS,
  discrete: DISCRETE,
  defaults: DEFAULTS,
  schema: HatConfigSchema,
  presets: HAT_PRESETS,

  render(cfg: HatConfig, vc: VoiceCtx, when: number, amp: number, mod?: ModValues): void {
    const { ctx, destination } = vc;

    const cutoff = knobValue(cfg, 'cutoff', mod);
    const q      = knobValue(cfg, 'q', mod);
    const decay  = knobValue(cfg, 'decay', mod) / 1000;
    const pitch  = knobValue(cfg, 'pitch', mod);

    // Filter cascade: `hp` = broad airy shaker/caxixi; `bp` = metallic
    // TR-808 6-oscillator bank + noise sizzle through HP→BP.
    const hp = createBiquad(ctx);
    hp.type = 'highpass';
    hp.frequency.value = cutoff;
    hp.Q.value = q;
    let tail: AudioNode = hp;

    if (cfg.character === 'bp') {
      const bp = createBiquad(ctx);
      bp.type = 'bandpass';
      bp.frequency.value = Math.min(18000, cutoff + pitch * 3500);
      bp.Q.value = Math.max(0.5, q * 1.4);
      hp.connect(bp);
      tail = bp;

      // 6-oscillator inharmonic metallic bank scaled by pitch.
      const bankMix = createGain(ctx);
      bankMix.gain.value = 0.22;
      const pitchScale = 0.72 + pitch * 0.65;
      for (const baseHz of METALLIC_RATIOS) {
        const osc = createOsc(ctx);
        osc.type = 'square';
        osc.frequency.value = baseHz * pitchScale;
        osc.connect(bankMix);
        osc.start(when);
        osc.stop(when + decay + 0.03);
      }
      bankMix.connect(hp);

      // Subtle noise sizzle blended alongside the metallic bank.
      const noise = createNoise(ctx, decay + 0.05);
      const noiseMix = createGain(ctx);
      noiseMix.gain.value = 0.35;
      noise.connect(noiseMix);
      noiseMix.connect(hp);
      startNoise(noise, when, when + decay + 0.03);

      const env = ampEnvelope(ctx, when, amp * 0.6, 0.0015, decay);
      tail.connect(env);
      env.connect(destination);
    } else {
      // Shaker / gourd mode: pure filtered noise with softer 6 ms onset
      // so beads/seeds feel brushed rather than clicked.
      const noise = createNoise(ctx, decay + 0.05);
      const env = ampEnvelope(ctx, when, amp * 0.52, 0.006, decay);
      noise.connect(hp);
      tail.connect(env);
      env.connect(destination);
      startNoise(noise, when, when + decay + 0.03);
    }
  },
};
