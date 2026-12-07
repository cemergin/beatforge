// Plaits / Elements physical-modeling voice machine.
// Inspired by Émilie Gillet's MIT-licensed Mutable Instruments Plaits &
// Elements drum/modal engines — implemented in pure Web Audio DSP for
// instant zero-latency offline playback with zero WASM overhead.
//
// Five switchable physical/analog drum models:
//   - analogKick:  Bridged-T style resonant kick + sub body + tanh drive
//   - analogSnare: Dual-mode Bridged-T membrane + snappy high-passed wires
//   - analogHat:   Plaits 6-osc metallic cluster + noise SVF
//   - modal:       8-mode circular-membrane / bar / bell resonator (Bessel ratios)
//   - fmDrum:      2-op FM percussion with pitch & index envelopes

import { z } from 'zod';
import type { DiscreteSpec, KnobSpec, ModValues, VoiceCtx, VoiceMachine } from '../types';
import { knobValue } from '../types';
import {
  ampEnvelope,
  createBiquad,
  createGain,
  createNoise,
  createOsc,
  createSoftClipper,
  startNoise,
} from '../_shared/audio';

const KNOBS = [
  { id: 'pitch',     label: 'Pitch',     min: 30,  max: 1200, default: 65,   curve: 'exp', unit: 'Hz' },
  { id: 'harmonics', label: 'Harmonics', min: 0,   max: 1,    default: 0.45, curve: 'lin', unit: '%' },
  { id: 'timbre',    label: 'Timbre',    min: 0,   max: 1,    default: 0.5,  curve: 'lin', unit: '%' },
  { id: 'morph',     label: 'Morph',     min: 0,   max: 1,    default: 0.4,  curve: 'lin', unit: '%' },
  { id: 'decay',     label: 'Decay',     min: 30,  max: 2500, default: 420,  curve: 'exp', unit: 'ms' },
] as const satisfies readonly KnobSpec[];

const PLAITS_MODELS = ['analogKick', 'analogSnare', 'analogHat', 'modal', 'fmDrum'] as const;
export type PlaitsModel = typeof PLAITS_MODELS[number];

const DISCRETE = [
  { id: 'model', label: 'Engine', options: PLAITS_MODELS, default: 'analogKick' as const },
] as const satisfies readonly DiscreteSpec[];

const PlaitsConfigSchema = z.object({
  archetype: z.literal('plaits'),
  pitch:     z.number().min(KNOBS[0].min).max(KNOBS[0].max),
  harmonics: z.number().min(KNOBS[1].min).max(KNOBS[1].max),
  timbre:    z.number().min(KNOBS[2].min).max(KNOBS[2].max),
  morph:     z.number().min(KNOBS[3].min).max(KNOBS[3].max),
  decay:     z.number().min(KNOBS[4].min).max(KNOBS[4].max),
  model:     z.enum(PLAITS_MODELS),
});

export type PlaitsConfig = z.infer<typeof PlaitsConfigSchema>;

const DEFAULTS: PlaitsConfig = {
  archetype: 'plaits',
  pitch: 65, harmonics: 0.45, timbre: 0.5, morph: 0.4, decay: 420, model: 'analogKick',
};

export const PLAITS_PRESETS: Record<string, Partial<PlaitsConfig>> = {
  kick:     { model: 'analogKick',  pitch: 56,  harmonics: 0.45, timbre: 0.55, morph: 0.45, decay: 420 },
  snare:    { model: 'analogSnare', pitch: 190, harmonics: 0.48, timbre: 0.62, morph: 0.55, decay: 185 },
  hat:      { model: 'analogHat',   pitch: 340, harmonics: 0.68, timbre: 0.72, morph: 0.35, decay: 70  },
  openHat:  { model: 'analogHat',   pitch: 340, harmonics: 0.72, timbre: 0.75, morph: 0.45, decay: 340 },
  modal:    { model: 'modal',       pitch: 220, harmonics: 0.5,  timbre: 0.6,  morph: 0.4,  decay: 950 },
  gong:     { model: 'modal',       pitch: 110, harmonics: 0.85, timbre: 0.7,  morph: 0.3,  decay: 2200 },
  marimba:  { model: 'modal',       pitch: 330, harmonics: 0.12, timbre: 0.5,  morph: 0.6,  decay: 520 },
  fmDrum:   { model: 'fmDrum',      pitch: 140, harmonics: 0.62, timbre: 0.7,  morph: 0.55, decay: 260 },
};

// Plaits metallic cluster ratios (from plaits/dsp/drums/hi_hat.h)
const PLAITS_HAT_RATIOS = [1.0, 1.342, 1.2312, 1.6532, 1.9523, 2.1523] as const;

// Circular drumhead Bessel-function mode ratios (Chladni J_mn zeros)
const MEMBRANE_MODES = [1.0, 1.594, 2.136, 2.296, 2.653, 2.918, 3.156, 3.501] as const;
// Harmonic bar/string ratios
const HARMONIC_MODES = [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0] as const;

export const Plaits: VoiceMachine<PlaitsConfig> = {
  id: 'plaits',
  label: 'Plaits',
  category: 'voice',
  knobs: KNOBS,
  discrete: DISCRETE,
  defaults: DEFAULTS,
  schema: PlaitsConfigSchema,
  presets: PLAITS_PRESETS,

  render(cfg: PlaitsConfig, vc: VoiceCtx, when: number, amp: number, mod?: ModValues): void {
    const { ctx, destination } = vc;
    const pitch     = knobValue(cfg, 'pitch', mod);
    const harmonics = knobValue(cfg, 'harmonics', mod);
    const timbre    = knobValue(cfg, 'timbre', mod);
    const morph     = knobValue(cfg, 'morph', mod);
    const decay     = knobValue(cfg, 'decay', mod) / 1000;

    switch (cfg.model) {
      case 'analogKick': {
        // Bridged-T style resonant bass drum: fast pitch-swept sine body +
        // resonant impulse exciter + harmonics-controlled soft overdrive.
        const startHz = Math.min(900, pitch * (2.2 + morph * 3.5));
        const sweepSec = 0.015 + morph * 0.085;

        const osc = createOsc(ctx);
        osc.type = 'sine';
        osc.frequency.setValueAtTime(startHz, when);
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, pitch), when + sweepSec);

        const bodyEnv = ampEnvelope(ctx, when, amp * 1.15, 0.0018, decay);
        if (typeof ctx.createWaveShaper === 'function' && harmonics > 0.05) {
          const shaper = createSoftClipper(ctx, 1.2 + harmonics * 2.4);
          osc.connect(shaper);
          shaper.connect(bodyEnv);
        } else {
          osc.connect(bodyEnv);
        }
        bodyEnv.connect(destination);
        osc.start(when);
        osc.stop(when + decay + 0.05);

        // Resonant punch click (timbre controls brightness)
        if (timbre > 0.05) {
          const n = createNoise(ctx, 0.025);
          const bp = createBiquad(ctx);
          bp.type = 'bandpass';
          bp.frequency.value = 600 + timbre * 3600;
          bp.Q.value = 2.0;
          const cg = createGain(ctx);
          cg.gain.setValueAtTime(amp * 0.55 * timbre, when);
          cg.gain.exponentialRampToValueAtTime(0.0001, when + 0.014);
          n.connect(bp);
          bp.connect(cg);
          cg.connect(destination);
          startNoise(n, when, when + 0.02);
        }
        break;
      }

      case 'analogSnare': {
        // Dual Bridged-T membrane modes + snappy high-passed noise wires.
        const modeRatio = 1.45 + harmonics * 0.75;
        const m1 = createOsc(ctx);
        m1.type = 'triangle';
        m1.frequency.setValueAtTime(pitch * 1.5, when);
        m1.frequency.exponentialRampToValueAtTime(Math.max(40, pitch), when + 0.016);

        const m2 = createOsc(ctx);
        m2.type = 'sine';
        m2.frequency.setValueAtTime(pitch * modeRatio * 1.35, when);
        m2.frequency.exponentialRampToValueAtTime(Math.max(40, pitch * modeRatio), when + 0.014);

        const bodyEnv = ampEnvelope(ctx, when, amp * (0.75 - morph * 0.3), 0.0015, decay * 0.55);
        m1.connect(bodyEnv);
        m2.connect(bodyEnv);
        bodyEnv.connect(destination);
        m1.start(when);
        m2.start(when);
        m1.stop(when + decay * 0.65 + 0.04);
        m2.stop(when + decay * 0.65 + 0.04);

        // Snare wires: HP → BP filtered noise
        const n = createNoise(ctx, decay + 0.05);
        const hp = createBiquad(ctx);
        hp.type = 'highpass';
        hp.frequency.value = 900 + timbre * 2400;
        const bp = createBiquad(ctx);
        bp.type = 'bandpass';
        bp.frequency.value = 1800 + timbre * 4500;
        bp.Q.value = 0.7 + harmonics * 1.2;
        const nEnv = ampEnvelope(ctx, when, amp * (0.4 + morph * 0.65), 0.0015, decay);
        n.connect(hp);
        hp.connect(bp);
        bp.connect(nEnv);
        nEnv.connect(destination);
        startNoise(n, when, when + decay + 0.03);
        break;
      }

      case 'analogHat': {
        // Plaits 6-osc metallic square bank + noise blend through SVF HP→BP.
        const hp = createBiquad(ctx);
        hp.type = 'highpass';
        hp.frequency.value = 3500 + timbre * 6500;
        hp.Q.value = 0.8 + morph * 2.0;

        const bp = createBiquad(ctx);
        bp.type = 'bandpass';
        bp.frequency.value = Math.min(18000, 5000 + timbre * 8500);
        bp.Q.value = 0.9 + morph * 1.6;
        hp.connect(bp);

        const bankGain = createGain(ctx);
        bankGain.gain.value = 0.24 * (0.35 + harmonics * 0.85);
        for (const r of PLAITS_HAT_RATIOS) {
          const o = createOsc(ctx);
          o.type = 'square';
          o.frequency.value = Math.min(16000, pitch * 2.2 * r);
          o.connect(bankGain);
          o.start(when);
          o.stop(when + decay + 0.03);
        }
        bankGain.connect(hp);

        const n = createNoise(ctx, decay + 0.05);
        const nGain = createGain(ctx);
        nGain.gain.value = 0.5 * (1 - harmonics * 0.5);
        n.connect(nGain);
        nGain.connect(hp);
        startNoise(n, when, when + decay + 0.03);

        const env = ampEnvelope(ctx, when, amp * 0.65, 0.0012, decay);
        bp.connect(env);
        env.connect(destination);
        break;
      }

      case 'modal': {
        // Elements / Plaits 8-mode physical-modeling resonator.
        // `harmonics` morphs from harmonic bar (0) → circular drumhead (0.5) → metallic bell (1).
        const ex = createNoise(ctx, 0.03);
        const exFilt = createBiquad(ctx);
        exFilt.type = 'bandpass';
        exFilt.frequency.value = Math.max(300, Math.min(9000, pitch * (2 + timbre * 6)));
        exFilt.Q.value = 1.2;
        const exEnv = createGain(ctx);
        const exDur = 0.004 + (1 - morph) * 0.018;
        exEnv.gain.setValueAtTime(amp * (0.2 + morph * 0.35), when);
        exEnv.gain.exponentialRampToValueAtTime(0.0001, when + exDur);
        ex.connect(exFilt);
        exFilt.connect(exEnv);
        exEnv.connect(destination);
        startNoise(ex, when, when + exDur + 0.01);

        const modeCount = 8;
        for (let i = 0; i < modeCount; i++) {
          const hRatio = HARMONIC_MODES[i];
          const mRatio = MEMBRANE_MODES[i];
          // Blend harmonic ↔ circular membrane ↔ stretched inharmonic bell
          const ratio = harmonics <= 0.5
            ? hRatio + (mRatio - hRatio) * (harmonics * 2)
            : mRatio * (1 + (harmonics - 0.5) * 0.35 * (i * 0.25));
          const freq = pitch * ratio;
          if (freq > 18000) continue;

          // Higher modes decay faster (air & material damping) and roll off by timbre.
          const modeDecay = decay / (1 + i * (0.45 + (1 - timbre) * 0.9));
          const modeAmp = amp * (0.42 / Math.pow(i + 1, 1.35 - timbre * 0.55));

          const osc = createOsc(ctx);
          osc.type = 'sine';
          if (i === 0 && morph > 0.3) {
            osc.frequency.setValueAtTime(freq * (1 + morph * 0.08), when);
            osc.frequency.exponentialRampToValueAtTime(Math.max(20, freq), when + 0.022);
          } else {
            osc.frequency.value = freq;
          }
          const env = ampEnvelope(ctx, when, modeAmp, 0.0018, modeDecay);
          osc.connect(env);
          env.connect(destination);
          osc.start(when);
          osc.stop(when + modeDecay + 0.05);
        }
        break;
      }

      case 'fmDrum': {
        // Plaits 2-op FM drum: pitch-swept carrier + exponentially decaying FM index.
        const ratio = 0.5 + harmonics * 4.5;
        const carrier = createOsc(ctx);
        carrier.type = 'sine';
        carrier.frequency.setValueAtTime(pitch * (1 + morph * 2.4), when);
        carrier.frequency.exponentialRampToValueAtTime(Math.max(25, pitch), when + 0.015 + morph * 0.06);

        const modulator = createOsc(ctx);
        modulator.type = 'sine';
        modulator.frequency.value = pitch * ratio;

        const modGain = createGain(ctx);
        const peakIndex = pitch * (0.5 + timbre * 5.0);
        modGain.gain.setValueAtTime(peakIndex, when);
        modGain.gain.exponentialRampToValueAtTime(0.01, when + Math.max(0.02, decay * 0.45));

        modulator.connect(modGain);
        modGain.connect(carrier.frequency);

        const env = ampEnvelope(ctx, when, amp * 0.95, 0.0015, decay);
        carrier.connect(env);
        env.connect(destination);

        carrier.start(when);
        modulator.start(when);
        carrier.stop(when + decay + 0.05);
        modulator.stop(when + decay + 0.05);
        break;
      }
    }
  },
};
