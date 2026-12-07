// Client-side OfflineAudioContext WAV loop renderer for Studio.
// Renders 2 bars (or N bars) of the active pattern with full voice machines,
// per-channel level/pan/colorFX, swing, grooveOffsets, mute/solo, and master
// limiter into a standard 16-bit PCM stereo .wav file ready for any DAW/sampler.

import { triggerVoice } from './machines/registry';
import { buildColorFxModule, createDelayFx, createReverb } from './machines/fx';
import { ChannelStrip } from './runtime/ChannelStrip';
import { loadSampleBuffer, type SampleId } from './runtime/sample-bank';
import type { SoundSequence } from './runtime/sound-engine';
import type { Channel } from '../patterns/types-sound';
import type { StepUnit } from '../patterns/types';

export interface WavExportParams {
  name: string;
  sequence: SoundSequence;
  channels: readonly Channel[];
  bpm: number;
  stepUnit: StepUnit;
  stepsPerBar: number;
  swing: number;
  grooveOffsets?: readonly number[];
  strongAmp: number;
  weakAmp: number;
  mutedChannels?: ReadonlySet<number>;
  soloChannel?: number | null;
  reverbWet: number;
  reverbSize: number;
  reverbDecay: number;
  delayWet: number;
  delayTime: number;
  delayFeedback: number;
  bars?: number;
  sampleRate?: number;
}

/** Encode a rendered AudioBuffer as a standard 16-bit PCM RIFF/WAVE Blob. */
export function encodeWav16(buffer: AudioBuffer): Blob {
  const numChannels = buffer.numberOfChannels;
  const sampleRate = buffer.sampleRate;
  const numFrames = buffer.length;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numFrames * blockAlign;
  const out = new ArrayBuffer(44 + dataSize);
  const view = new DataView(out);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true);  // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  const chData: Float32Array[] = [];
  for (let c = 0; c < numChannels; c++) chData.push(buffer.getChannelData(c));

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    for (let c = 0; c < numChannels; c++) {
      const s = Math.max(-1, Math.min(1, chData[c][i] ?? 0));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
  }

  return new Blob([out], { type: 'audio/wav' });
}

/** Render a seamless N-bar WAV loop offline and trigger a browser download. */
export async function exportStudioWavLoop(params: WavExportParams): Promise<string> {
  const OfflineCtx = window.OfflineAudioContext
    ?? (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext;
  if (!OfflineCtx) {
    throw new Error('OfflineAudioContext is not supported in this browser.');
  }

  const bars = Math.max(1, Math.min(8, Math.floor(params.bars ?? 2)));
  const sampleRate = params.sampleRate ?? 44100;
  const mainStepSec = 240 / (Math.max(20, params.bpm) * params.stepUnit);
  const barSec = mainStepSec * params.stepsPerBar;
  const loopSec = barSec * bars;
  const totalFrames = Math.max(1, Math.round(loopSec * sampleRate));

  const offline = new OfflineCtx(2, totalFrames, sampleRate);
  const ctx = offline as unknown as AudioContext;

  // Preload any Sampler channel WAV buffers into this offline context.
  const sampleLoads: Array<Promise<unknown>> = [];
  for (const ch of params.channels) {
    const m = ch.machine;
    if (m.archetype === 'sampler' && 'sample' in m && typeof m.sample === 'string') {
      sampleLoads.push(loadSampleBuffer(ctx, m.sample as SampleId));
    }
  }
  if (sampleLoads.length > 0) await Promise.all(sampleLoads);

  // Master bus + limiter + dry/reverb/delay sends (mirrors SoundEngine).
  const master = ctx.createGain();
  master.gain.value = 0.88;
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -6;
  limiter.knee.value = 12;
  limiter.ratio.value = 4;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.14;
  master.connect(limiter);
  limiter.connect(ctx.destination);

  const dry = ctx.createGain();
  dry.gain.value = 0.85;
  dry.connect(master);

  const revBus = ctx.createGain();
  const dlyBus = ctx.createGain();
  const reverbFx = createReverb(ctx, {
    wet: params.reverbWet, size: params.reverbSize, decay: params.reverbDecay,
  });
  const delayFx = createDelayFx(ctx, {
    wet: params.delayWet, time: params.delayTime, feedback: params.delayFeedback,
  });

  const revHp = ctx.createBiquadFilter();
  revHp.type = 'highpass';
  revHp.frequency.value = 190;
  if (reverbFx.input) revBus.connect(reverbFx.input);
  if (reverbFx.output) reverbFx.output.connect(revHp).connect(master);
  if (delayFx.input) dlyBus.connect(delayFx.input);
  if (delayFx.output) delayFx.output.connect(master);

  const strips = params.channels.map((ch) => {
    const strip = new ChannelStrip(ctx, dry, revBus, dlyBus, buildColorFxModule);
    strip.applyParams(ch.effects);
    strip.applyColorFx(ch.effects.colorFx);
    return strip;
  });

  const offsets = params.grooveOffsets ?? [];
  const muted = params.mutedChannels ?? new Set<number>();
  const solo = params.soloChannel ?? null;

  for (let ch = 0; ch < params.channels.length; ch++) {
    if (solo !== null ? ch !== solo : muted.has(ch)) continue;
    const row = params.sequence[ch];
    if (!row || row.length === 0) continue;
    const ringSteps = row.length;
    const stepSec = barSec / ringSteps;
    const isMainRate = ringSteps === params.stepsPerBar;
    const applySwing = isMainRate && params.stepUnit !== 4 && params.swing !== 0.5;
    const totalSteps = Math.round(loopSec / stepSec);

    for (let idx = 0; idx < totalSteps; idx++) {
      const stepIdx = idx % ringSteps;
      const v = row[stepIdx] ?? 0;
      if (v <= 0) continue;
      let t = idx * stepSec;
      if (applySwing && (idx % 2) === 1) {
        t += (params.swing - 0.5) * 2 * mainStepSec;
      }
      if (isMainRate && offsets.length > 0) {
        t += (offsets[stepIdx % offsets.length] ?? 0) * mainStepSec;
      }
      if (t < 0 || t >= loopSec) continue;
      const amp = v === 2 ? params.strongAmp : params.weakAmp;
      triggerVoice(params.channels[ch].machine, { ctx, destination: strips[ch].input }, t, amp);
    }
  }

  const rendered = await offline.startRendering();
  const blob = encodeWav16(rendered);
  const safeName = (params.name || 'beatforge-loop')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'beatforge-loop';
  const filename = `${safeName}-${Math.round(params.bpm)}bpm-${bars}bars.wav`;

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}
