// Kick voice machine — pitch sweep + optional click transient.
// Covers 808/909/707 kicks, sub-kick, dub kick.
//
// Synthesis recipe (matches the legacy 808/909/707 kick voices in
// audio/kits/drum-machine.ts but parameterized as data):
//   1. One sine oscillator pitched at `pitch`, exp-ramped to `pitchEnd`
//      over `pitchDecay` ms (the "thump").
//   2. Linear-attack / exp-decay amp envelope with `decay` ms tail.
//   3. Optional `click` (0..1) layer: short square burst at 2.4 kHz
//      mixed under the body. 0 = pure 808 sine; 1 = aggressive 909
//      transient.

import { z } from 'zod';
import type { KnobSpec, ModValues, VoiceCtx, VoiceMachine } from '../types';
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
  { id: 'pitch',      label: 'Pitch',       min: 30,  max: 400,  default: 150, curve: 'exp', unit: 'Hz' },
  { id: 'pitchEnd',   label: 'Pitch End',   min: 20,  max: 200,  default: 40,  curve: 'exp', unit: 'Hz' },
  { id: 'pitchDecay', label: 'Pitch Decay', min: 5,   max: 500,  default: 80,  curve: 'exp', unit: 'ms' },
  { id: 'decay',      label: 'Decay',       min: 50,  max: 2000, default: 600, curve: 'exp', unit: 'ms' },
  { id: 'click',      label: 'Click',       min: 0,   max: 1,    default: 0,   curve: 'lin', unit: '%' },
] as const satisfies readonly KnobSpec[];

const KickConfigSchema = z.object({
  archetype: z.literal('kick'),
  pitch:      z.number().min(KNOBS[0].min).max(KNOBS[0].max),
  pitchEnd:   z.number().min(KNOBS[1].min).max(KNOBS[1].max),
  pitchDecay: z.number().min(KNOBS[2].min).max(KNOBS[2].max),
  decay:      z.number().min(KNOBS[3].min).max(KNOBS[3].max),
  click:      z.number().min(KNOBS[4].min).max(KNOBS[4].max),
});

export type KickConfig = z.infer<typeof KickConfigSchema>;

const DEFAULTS: KickConfig = {
  archetype: 'kick',
  pitch: 150, pitchEnd: 40, pitchDecay: 80, decay: 600, click: 0,
};

/** Knob-value bundles matching the existing built-in kit voices.
 *  Phase 2 will reference these when migrating the 808/909/707 kits. */
// Presets target faithful re-creation of the legacy 808/909/707 kick
// voices in audio/kits/drum-machine.ts (where the click is fixed at
// `amp * 0.2` for 909/707). Legacy click → `click: 0.4` here because
// the renderer maps 0..1 → `amp * 0..0.5` for headroom.
export const KICK_PRESETS: Record<string, Partial<KickConfig>> = {
  '808':   { pitch: 150, pitchEnd: 40, pitchDecay: 80,  decay: 600, click: 0 },
  '909':   { pitch: 180, pitchEnd: 42, pitchDecay: 80,  decay: 350, click: 0.4 },
  '707':   { pitch: 140, pitchEnd: 55, pitchDecay: 80,  decay: 280, click: 0.4 },
  '606':   { pitch: 165, pitchEnd: 52, pitchDecay: 45,  decay: 220, click: 0.35 },
  cr78:    { pitch: 120, pitchEnd: 56, pitchDecay: 38,  decay: 190, click: 0.15 },
  brute:   { pitch: 210, pitchEnd: 38, pitchDecay: 65,  decay: 420, click: 0.8 },
  lofi:    { pitch: 115, pitchEnd: 46, pitchDecay: 70,  decay: 340, click: 0.2 },
  elektron:{ pitch: 195, pitchEnd: 36, pitchDecay: 55,  decay: 480, click: 0.5 },
  sub:     { pitch: 90,  pitchEnd: 30, pitchDecay: 120, decay: 900, click: 0 },
  punch:   { pitch: 200, pitchEnd: 60, pitchDecay: 40,  decay: 250, click: 0.7 },
  // World — handheld + folk drums voiced through the kick model.
  doum:    { pitch: 110, pitchEnd: 60, pitchDecay: 60,  decay: 380, click: 0.1 },
  surdo:   { pitch: 80,  pitchEnd: 50, pitchDecay: 100, decay: 700, click: 0 },
  bayan:   { pitch: 95,  pitchEnd: 70, pitchDecay: 90,  decay: 500, click: 0 },
  acoustic:{ pitch: 130, pitchEnd: 55, pitchDecay: 50,  decay: 450, click: 0.25 },
};

export const Kick: VoiceMachine<KickConfig> = {
  id: 'kick',
  label: 'Kick',
  category: 'voice',
  knobs: KNOBS,
  defaults: DEFAULTS,
  schema: KickConfigSchema,
  presets: KICK_PRESETS,

  render(cfg: KickConfig, vc: VoiceCtx, when: number, amp: number, mod?: ModValues): void {
    const { ctx, destination } = vc;

    const pitch      = knobValue(cfg, 'pitch', mod);
    const pitchEnd   = knobValue(cfg, 'pitchEnd', mod);
    const pitchDecay = knobValue(cfg, 'pitchDecay', mod) / 1000;
    const decay      = knobValue(cfg, 'decay', mod) / 1000;
    const click      = knobValue(cfg, 'click', mod);

    // Body: two-stage sine pitch sweep (fast initial skin-stretch drop
    // into the main sub sweep) + warm tanh soft-saturation so the kick
    // translates cleanly on laptop/phone speakers too.
    const osc = createOsc(ctx);
    osc.type = 'sine';
    const impactHz = Math.min(800, pitch * 1.8);
    osc.frequency.setValueAtTime(impactHz, when);
    osc.frequency.exponentialRampToValueAtTime(Math.max(0.0001, pitch), when + 0.004);
    osc.frequency.exponentialRampToValueAtTime(
      Math.max(0.0001, pitchEnd),
      when + Math.max(0.006, pitchDecay),
    );
    const env = ampEnvelope(ctx, when, amp * 1.15, 0.002, decay);
    if (typeof ctx.createWaveShaper === 'function') {
      const drive = createSoftClipper(ctx, 1.55);
      osc.connect(drive);
      drive.connect(env);
    } else {
      osc.connect(env);
    }
    env.connect(destination);
    osc.start(when);
    osc.stop(when + decay + 0.05);

    // Click: band-passed beater impact transient (noise burst + crisp
    // triangle knock) instead of a raw square beep — sounds like a real
    // felt/plastic beater hitting the head.
    if (click > 0) {
      const n = createNoise(ctx, 0.025);
      const bp = createBiquad(ctx);
      bp.type = 'bandpass';
      bp.frequency.value = 2200 + click * 1200;
      bp.Q.value = 1.4;
      const cg = createGain(ctx);
      cg.gain.setValueAtTime(amp * 0.65 * click, when);
      cg.gain.exponentialRampToValueAtTime(0.0001, when + 0.012);
      n.connect(bp);
      bp.connect(cg);
      cg.connect(destination);
      startNoise(n, when, when + 0.018);

      const knock = createOsc(ctx);
      knock.type = 'triangle';
      knock.frequency.setValueAtTime(950, when);
      knock.frequency.exponentialRampToValueAtTime(180, when + 0.009);
      const kg = createGain(ctx);
      kg.gain.setValueAtTime(amp * 0.35 * click, when);
      kg.gain.exponentialRampToValueAtTime(0.0001, when + 0.011);
      knock.connect(kg);
      kg.connect(destination);
      knock.start(when);
      knock.stop(when + 0.015);
    }
  },
};
