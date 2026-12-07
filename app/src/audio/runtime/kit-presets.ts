// Kit-preset bridge — maps the legacy KitId × VoiceId space onto the
// modular VOICE_MACHINES + presets system. Lets Practice / Library /
// legacy Studio keep their `setKit('808')`-style API while the actual
// audio comes out of the unified machines/voice catalog.
//
// Each (kit, voice) entry picks an archetype + preset id. setKit(k)
// applies all five voice presets across the engine's channels in
// ALL_VOICES order. The engine's per-channel adapters then drive the
// machines through the same .set() path everything else uses.
//
// Keep this file in sync with audio/machines/voice/{kick,snare,hat,…}.ts
// presets — when we add a world preset there, expose it here too.

import { ALL_KITS, type KitId, type VoiceId } from '../../patterns/types';
import type { ColorFx } from '../../patterns/types-sound';
import type { MachineConfig } from '../machines/types';
import { VOICE_MACHINES, type VoiceArchetypeId } from '../machines/registry';

interface VoicePreset {
  archetype: VoiceArchetypeId;
  preset: string;
}

/** Per-kit voice mapping. ALL_KITS guarantees every KitId has an
 *  entry; per-voice records cover all five VoiceIds. Drift caught at
 *  compile time via the satisfies clause. */
export const KIT_VOICE_PRESETS = {
  '808': {
    KK: { archetype: 'kick',  preset: '808' },
    SN: { archetype: 'snare', preset: '808' },
    HH: { archetype: 'hat',   preset: '808closed' },
    OH: { archetype: 'hat',   preset: '808open' },
    CP: { archetype: 'clap',  preset: '808' },
  },
  '909': {
    KK: { archetype: 'kick',  preset: '909' },
    SN: { archetype: 'snare', preset: '909' },
    HH: { archetype: 'hat',   preset: '909closed' },
    OH: { archetype: 'hat',   preset: '909open' },
    CP: { archetype: 'clap',  preset: 'finger' },
  },
  '707': {
    KK: { archetype: 'kick',  preset: '707' },
    SN: { archetype: 'snare', preset: '707' },
    HH: { archetype: 'hat',   preset: '707closed' },
    OH: { archetype: 'hat',   preset: '707open' },
    CP: { archetype: 'clap',  preset: '808' },
  },
  '727': {
    KK: { archetype: 'cowbell', preset: '727' },
    SN: { archetype: 'cowbell', preset: 'clave' },
    HH: { archetype: 'cowbell', preset: 'agogo' },
    OH: { archetype: 'cowbell', preset: 'woodblock' },
    CP: { archetype: 'clap',    preset: '808' },
  },
  // Roland TR-606 / Behringer RD-6 — crisp, metallic-taut analog.
  '606': {
    KK: { archetype: 'kick',  preset: '606' },
    SN: { archetype: 'snare', preset: '606' },
    HH: { archetype: 'hat',   preset: '606closed' },
    OH: { archetype: 'hat',   preset: '606open' },
    CP: { archetype: 'tom',   preset: 'high' },
  },
  // Roland CR-78 / Behringer RD-78 — warm vintage 1978 disco/synth-pop.
  cr78: {
    KK: { archetype: 'kick',    preset: 'cr78' },
    SN: { archetype: 'snare',   preset: 'cr78' },
    HH: { archetype: 'hat',     preset: 'cr78' },
    OH: { archetype: 'hat',     preset: 'maraca' },
    CP: { archetype: 'cowbell', preset: 'rim' },
  },
  // Korg Volca Drum — wavefolded & modal resonator DSP percussion.
  volca: {
    KK: { archetype: 'wavefolder', preset: 'volcaKick' },
    SN: { archetype: 'wavefolder', preset: 'volcaSnare' },
    HH: { archetype: 'hat',        preset: 'sizzle' },
    OH: { archetype: 'modal',      preset: 'pot' },
    CP: { archetype: 'wavefolder', preset: 'zap' },
  },
  // Arturia DrumBrute Impact — raw, punchy overdriven analog + FM drum.
  brute: {
    KK: { archetype: 'kick',  preset: 'brute' },
    SN: { archetype: 'snare', preset: 'brute' },
    HH: { archetype: 'hat',   preset: 'brute' },
    OH: { archetype: 'fm',    preset: 'bruteFm' },
    CP: { archetype: 'clap',  preset: 'slap' },
  },
  // Sonicware LIVEN Lofi-12 — dusty 12-bit bitcrushed grooves + warm FM.
  liven: {
    KK: { archetype: 'kick',  preset: 'lofi' },
    SN: { archetype: 'snare', preset: 'lofi' },
    HH: { archetype: 'hat',   preset: 'lofi' },
    OH: { archetype: 'fm',    preset: 'ep' },
    CP: { archetype: 'clap',  preset: 'body' },
  },
  // Elektron Model:Cycles / Digitone — sculpted 2-op FM drum kit.
  elektron: {
    KK: { archetype: 'kick', preset: 'elektron' },
    SN: { archetype: 'fm',   preset: 'fmSnare' },
    HH: { archetype: 'fm',   preset: 'fmHat' },
    OH: { archetype: 'fm',   preset: 'fmBell' },
    CP: { archetype: 'fm',   preset: 'fmRim' },
  },
  // Mutable Instruments Plaits / Elements — physical-modeling kit.
  plaits: {
    KK: { archetype: 'plaits', preset: 'kick' },
    SN: { archetype: 'plaits', preset: 'snare' },
    HH: { archetype: 'plaits', preset: 'hat' },
    OH: { archetype: 'plaits', preset: 'modal' },
    CP: { archetype: 'plaits', preset: 'fmDrum' },
  },
  // Recorded Gretsch Acoustic Drum Kit (CC0 Dirt-Samples, lazy-cached offline).
  acoustic: {
    KK: { archetype: 'sampler', preset: 'acKick' },
    SN: { archetype: 'sampler', preset: 'acSnare' },
    HH: { archetype: 'sampler', preset: 'acHat' },
    OH: { archetype: 'sampler', preset: 'acOpenHat' },
    CP: { archetype: 'sampler', preset: 'acClap' },
  },
  // Recorded North Indian Tabla (CC0 Dirt-Samples, lazy-cached offline).
  realTabla: {
    KK: { archetype: 'sampler', preset: 'tablaBayan' },
    SN: { archetype: 'sampler', preset: 'tablaDayan' },
    HH: { archetype: 'sampler', preset: 'tablaTe' },
    OH: { archetype: 'sampler', preset: 'tablaDhin' },
    CP: { archetype: 'sampler', preset: 'tablaFlick' },
  },
  // Recorded East Asian Percussion (Taiko, Shime, Hyoshigi, Ohkawa).
  realEast: {
    KK: { archetype: 'sampler', preset: 'taiko' },
    SN: { archetype: 'sampler', preset: 'shime' },
    HH: { archetype: 'sampler', preset: 'hyoshigi' },
    OH: { archetype: 'sampler', preset: 'ohkawaOpen' },
    CP: { archetype: 'sampler', preset: 'ohkawaMute' },
  },
  frameDrum: {
    KK: { archetype: 'kick',  preset: 'doum' },
    SN: { archetype: 'snare', preset: 'tek' },
    HH: { archetype: 'hat',   preset: 'riq' },
    OH: { archetype: 'modal', preset: 'frame' },
    CP: { archetype: 'clap',  preset: 'palmas' },
  },
  tabla: {
    KK: { archetype: 'kick',  preset: 'bayan' },
    SN: { archetype: 'snare', preset: 'dayan' },
    HH: { archetype: 'hat',   preset: 'closed' },
    OH: { archetype: 'modal', preset: 'tabla' },
    CP: { archetype: 'clap',  preset: 'finger' },
  },
  gamelan: {
    KK: { archetype: 'modal',   preset: 'gong' },
    SN: { archetype: 'modal',   preset: 'bell' },
    HH: { archetype: 'cowbell', preset: 'agogo' },
    OH: { archetype: 'modal',   preset: 'tank' },
    CP: { archetype: 'cowbell', preset: 'woodblock' },
  },
  congas: {
    KK: { archetype: 'tom',  preset: 'conga' },
    SN: { archetype: 'tom',  preset: 'djembe' },
    HH: { archetype: 'hat',  preset: 'caxixi' },
    OH: { archetype: 'tom',  preset: 'bongo' },
    CP: { archetype: 'clap', preset: 'palmas' },
  },
  latin: {
    KK: { archetype: 'cowbell', preset: 'clave' },
    SN: { archetype: 'cowbell', preset: 'woodblock' },
    HH: { archetype: 'hat',     preset: 'maraca' },
    OH: { archetype: 'cowbell', preset: 'agogo' },
    CP: { archetype: 'clap',    preset: 'palmas' },
  },
} as const satisfies Record<KitId, Record<VoiceId, VoicePreset>>;

/** Build a MachineConfig for one (kit, voice) cell — the archetype's
 *  defaults overlaid with the preset's tuning. Returns the kick
 *  defaults as a safe fallback when the kit / voice / preset isn't
 *  in the table (caller-side typo safety). */
export function buildKitMachine(kit: KitId, voice: VoiceId): MachineConfig {
  const cell = KIT_VOICE_PRESETS[kit]?.[voice];
  if (!cell) return { ...VOICE_MACHINES.kick.defaults };
  const machine = VOICE_MACHINES[cell.archetype];
  if (!machine) return { ...VOICE_MACHINES.kick.defaults };
  const presetValues = machine.presets?.[cell.preset];
  return { ...machine.defaults, ...(presetValues ?? {}) };
}

/** Default reverb-send level per kit. Kept for backwards compat with
 *  the legacy KitRecipe.reverbSend field — applied to every channel's
 *  reverbSend on setKit. World kits get more reverb (frame drums +
 *  gongs traditionally bloom into a room); 727 stays dry (percussion
 *  is sharper sounding without ambience). */
export const KIT_REVERB_SEND: Record<KitId, number> = {
  '808': 0.18,
  '909': 0.12,
  '707': 0.08,
  '727': 0.06,
  '606': 0.10,
  cr78: 0.16,
  volca: 0.14,
  brute: 0.09,
  liven: 0.24,
  elektron: 0.20,
  plaits: 0.22,
  frameDrum: 0.30,
  tabla: 0.22,
  gamelan: 0.34,
  congas: 0.20,
  latin: 0.10,
  acoustic: 0.16,
  realTabla: 0.20,
  realEast: 0.28,
};

/** Optional default per-channel Color FX for signature hardware kits
 *  (e.g. DrumBrute analog overdrive, LIVEN Lofi-12 12-bit crunch). */
export const KIT_COLOR_FX: Partial<Record<KitId, ColorFx>> = {
  brute: { type: 'overdrive', drive: 0.38, tone: 2800, mix: 0.45 },
  liven: { type: 'bitcrush',  bits: 10,    rate: 11000, mix: 0.55 },
};

/** Optional culturally accurate voice labels for acoustic / world kits
 *  so Practice & Studio display authentic instrument names (Düm/Tek,
 *  Bayan/Dayan, Gong/Bell, Taiko/Shime, etc.) instead of Kick/Snare/Hat. */
export const KIT_VOICE_LABELS: Partial<Record<KitId, Record<VoiceId, string>>> = {
  frameDrum: { KK: 'Düm', SN: 'Tek', HH: 'Riq', OH: 'Frame', CP: 'Palmas' },
  tabla:     { KK: 'Bayan', SN: 'Dayan', HH: 'Te', OH: 'Dhin', CP: 'Flick' },
  realTabla: { KK: 'Bayan', SN: 'Dayan', HH: 'Te', OH: 'Dhin', CP: 'Flick' },
  gamelan:   { KK: 'Gong', SN: 'Bell', HH: 'Agogo', OH: 'Tank', CP: 'Wood' },
  congas:    { KK: 'Conga', SN: 'Djembe', HH: 'Caxixi', OH: 'Bongo', CP: 'Palmas' },
  latin:     { KK: 'Clave', SN: 'Block', HH: 'Maraca', OH: 'Agogo', CP: 'Palmas' },
  realEast:  { KK: 'Taiko', SN: 'Shime', HH: 'Hyoshigi', OH: 'Ohkawa', CP: 'Mute' },
  '727':     { KK: 'Cowbell', SN: 'Clave', HH: 'Agogo', OH: 'Block', CP: 'Clap' },
};

/** Re-export ALL_KITS for downstream tests + UIs to iterate kits. */
export { ALL_KITS };
