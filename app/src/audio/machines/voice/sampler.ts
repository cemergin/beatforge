// Sampler voice machine — plays real-world CC0 / open-source one-shot
// percussion WAVs (TidalCycles Dirt-Samples) with pitch, LP tone, decay,
// analog drive, and sample-start offset. Lazy-loads & caches offline via
// Workbox; plays a clean transient fallback while fetching.

import { z } from 'zod';
import type { DiscreteSpec, KnobSpec, ModValues, VoiceCtx, VoiceMachine } from '../types';
import { knobValue } from '../types';
import {
  ampEnvelope,
  createBiquad,
  createGain,
  createOsc,
  createSoftClipper,
} from '../_shared/audio';
import { getSampleBuffer, SAMPLE_IDS, type SampleId } from '../../runtime/sample-bank';

const KNOBS = [
  { id: 'pitch', label: 'Pitch', min: -12, max: 12,    default: 0,     curve: 'lin', unit: 'st' },
  { id: 'tone',  label: 'Tone',  min: 400, max: 18000, default: 16000, curve: 'exp', unit: 'Hz' },
  { id: 'decay', label: 'Decay', min: 50,  max: 2500,  default: 900,   curve: 'exp', unit: 'ms' },
  { id: 'drive', label: 'Drive', min: 0,   max: 1,     default: 0,     curve: 'lin', unit: '%' },
  { id: 'start', label: 'Start', min: 0,   max: 0.35,  default: 0,     curve: 'lin', unit: 's' },
] as const satisfies readonly KnobSpec[];

const DISCRETE = [
  { id: 'sample', label: 'Sample', options: SAMPLE_IDS, default: 'acKick' as const },
] as const satisfies readonly DiscreteSpec[];

const SamplerConfigSchema = z.object({
  archetype: z.literal('sampler'),
  pitch:     z.number().min(KNOBS[0].min).max(KNOBS[0].max),
  tone:      z.number().min(KNOBS[1].min).max(KNOBS[1].max),
  decay:     z.number().min(KNOBS[2].min).max(KNOBS[2].max),
  drive:     z.number().min(KNOBS[3].min).max(KNOBS[3].max),
  start:     z.number().min(KNOBS[4].min).max(KNOBS[4].max),
  sample:    z.enum(SAMPLE_IDS),
});

export type SamplerConfig = z.infer<typeof SamplerConfigSchema>;

const DEFAULTS: SamplerConfig = {
  archetype: 'sampler',
  pitch: 0, tone: 16000, decay: 900, drive: 0, start: 0, sample: 'acKick',
};

export const SAMPLER_PRESETS: Record<string, Partial<SamplerConfig>> = {
  acKick:     { sample: 'acKick',     pitch: 0, tone: 14000, decay: 650,  drive: 0.1, start: 0 },
  acSnare:    { sample: 'acSnare',    pitch: 0, tone: 16000, decay: 550,  drive: 0.1, start: 0 },
  acHat:      { sample: 'acHat',      pitch: 0, tone: 18000, decay: 220,  drive: 0,   start: 0 },
  acOpenHat:  { sample: 'acOpenHat',  pitch: 0, tone: 18000, decay: 900,  drive: 0,   start: 0 },
  acClap:     { sample: 'acClap',     pitch: 0, tone: 15000, decay: 600,  drive: 0.1, start: 0 },
  tablaBayan: { sample: 'tablaBayan', pitch: 0, tone: 12000, decay: 900,  drive: 0,   start: 0 },
  tablaDayan: { sample: 'tablaDayan', pitch: 0, tone: 15000, decay: 650,  drive: 0,   start: 0 },
  tablaTe:    { sample: 'tablaTe',    pitch: 0, tone: 14000, decay: 350,  drive: 0,   start: 0 },
  tablaDhin:  { sample: 'tablaDhin',  pitch: 0, tone: 15000, decay: 850,  drive: 0,   start: 0 },
  tablaFlick: { sample: 'tablaFlick', pitch: 0, tone: 16000, decay: 450,  drive: 0,   start: 0 },
  taiko:      { sample: 'taiko',      pitch: 0, tone: 11000, decay: 1200, drive: 0.1, start: 0 },
  shime:      { sample: 'shime',      pitch: 0, tone: 15000, decay: 600,  drive: 0,   start: 0 },
  hyoshigi:   { sample: 'hyoshigi',   pitch: 0, tone: 17000, decay: 400,  drive: 0,   start: 0 },
  ohkawaOpen: { sample: 'ohkawaOpen', pitch: 0, tone: 14000, decay: 750,  drive: 0,   start: 0 },
  ohkawaMute: { sample: 'ohkawaMute', pitch: 0, tone: 12000, decay: 350,  drive: 0,   start: 0 },
};

export const Sampler: VoiceMachine<SamplerConfig> = {
  id: 'sampler',
  label: 'Sampler',
  category: 'voice',
  knobs: KNOBS,
  discrete: DISCRETE,
  defaults: DEFAULTS,
  schema: SamplerConfigSchema,
  presets: SAMPLER_PRESETS,

  render(cfg: SamplerConfig, vc: VoiceCtx, when: number, amp: number, mod?: ModValues): void {
    const { ctx, destination } = vc;
    const pitchSt = knobValue(cfg, 'pitch', mod);
    const tone    = knobValue(cfg, 'tone', mod);
    const decay   = knobValue(cfg, 'decay', mod) / 1000;
    const drive   = knobValue(cfg, 'drive', mod);
    const start   = knobValue(cfg, 'start', mod);
    const sampleId: SampleId = cfg.sample;

    const buf = getSampleBuffer(ctx, sampleId);
    if (!buf) {
      // Sample is lazy-loading (or offline before first cache) — fire a
      // subtle synthesized woody click so the beat stays audible immediately.
      const osc = createOsc(ctx);
      osc.type = 'triangle';
      const baseHz = sampleId.toLowerCase().includes('kick') || sampleId === 'taiko' || sampleId === 'tablaBayan'
        ? 95
        : sampleId.toLowerCase().includes('hat') ? 1400 : 280;
      osc.frequency.setValueAtTime(baseHz * 1.5, when);
      osc.frequency.exponentialRampToValueAtTime(baseHz, when + 0.02);
      const env = ampEnvelope(ctx, when, amp * 0.55, 0.002, Math.min(0.18, decay));
      osc.connect(env);
      env.connect(destination);
      osc.start(when);
      osc.stop(when + 0.22);
      return;
    }

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = Math.pow(2, pitchSt / 12);

    const lp = createBiquad(ctx);
    lp.type = 'lowpass';
    lp.frequency.value = tone;
    lp.Q.value = 0.7;

    const env = createGain(ctx);
    const dur = Math.min(decay, Math.max(0.05, buf.duration / src.playbackRate.value));
    const offset = Math.min(Math.max(0, start), Math.max(0, buf.duration - 0.02));
    const peak = amp * 1.15;
    if (offset > 0.0005) {
      env.gain.setValueAtTime(0.0001, when);
      env.gain.linearRampToValueAtTime(peak, when + 0.0025);
    } else {
      env.gain.setValueAtTime(peak, when);
    }
    env.gain.setValueAtTime(peak, when + Math.max(0.01, dur * 0.72));
    env.gain.exponentialRampToValueAtTime(0.0001, when + dur);

    src.connect(lp);
    if (drive > 0.02 && typeof ctx.createWaveShaper === 'function') {
      const shaper = createSoftClipper(ctx, 1 + drive * 3.0);
      lp.connect(shaper);
      shaper.connect(env);
    } else {
      lp.connect(env);
    }
    env.connect(destination);

    src.start(when, offset);
    src.stop(when + dur + 0.03);
  },
};
