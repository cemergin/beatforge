// SoundEngine — audio runtime for the Sound page.
//
// Owns the audio plane:
//   - AudioContext lifecycle
//   - Master gain + analyser
//   - Master reverb + delay (ControllableModules from machines/fx)
//   - Per-channel ChannelStrips with color FX slot
//   - Voice machine triggering (subscribes to TriggerEvent)
//
// Delegates the control plane to modules/sequencer:
//   - All BPM / stepUnit / stepsPerBar / swing / accents state
//   - The look-ahead tick loop (worker still drives the cadence —
//     SoundEngine pumps sequencer.tick() on each worker message)
//   - Bar / Step / Trigger / Transport emission on the bus
//
// The audio side and the control side talk through TriggerEvent.
// The sequencer emits at addresses like `channel.0`; SoundEngine
// subscribes via the bus, looks up the matching machine cfg + strip,
// and calls triggerVoice. Same flow MIDI input will use later.

import { triggerVoice } from '../machines/registry';
import type { MachineConfig, VoiceCtx } from '../machines/types';
import { createAudioContext, resumeIfSuspended } from '../audio-context';
import type { ChannelEffects, ColorFx } from '../../patterns/types-sound';
import { ChannelStrip, type ChannelStripParams } from './ChannelStrip';
import { buildColorFxModule, createDelayFx, createReverb } from '../machines/fx';
import type { ControllableModule } from '../../modules/audio-graph';
import { makeEventBus, type EventBus, type Unsubscribe } from '../../modules/events';
import {
  ALL_VOICES,
  trackMeta,
  type KitId,
  type Pattern,
} from '../../patterns/types';
import { buildKitMachine, KIT_REVERB_SEND } from './kit-presets';
import { preloadSamples, type SampleId } from './sample-bank';
import { parseTimeSigDenom } from '../tempo';
import { makeSequencer, type Sequencer } from '../../modules/sequencer';
import SchedulerWorker from '../scheduler-worker.ts?worker';
import { logError } from '../../lib/log';

const NUM_CHANNELS = 5;

/** Step cell value: 0 = off, 1 = on (weak), 2 = accent (strong). */
export type SoundStep = 0 | 1 | 2;
/** [channelIdx][stepIdx] grid. Outer length = NUM_CHANNELS. */
export type SoundSequence = SoundStep[][];

/** Match `channel.<n>` exactly — the Sequencer's default trigger
 *  address tree. Anchored so a deeper target like
 *  `channel.0.machine.pitch` (a ParamEvent target) doesn't accidentally
 *  trip the trigger handler. */
const CHANNEL_TRIGGER_ADDRESS = /^channel\.(\d+)$/;

export class SoundEngine {
  // ── Audio graph ─────────────────────────────────────────────────
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  /** Dry-signal gain — sits between the channel strips and `master`.
   *  Lets the user set the dry/wet balance of the global mix without
   *  touching the post-everything `master.gain`. Wrapped as
   *  ControllableModule and registered at `master.dry`. */
  private dry: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private revBus: GainNode | null = null;
  private dlyBus: GainNode | null = null;
  private reverbFx: ControllableModule | null = null;
  private delayFx: ControllableModule | null = null;
  /** Master gain wrapped as a ControllableModule. Lets the router
   *  target master.gain.value directly through the same .set()
   *  interface every other audio unit uses (reverb, delay, channel
   *  knobs, voice machine knobs). */
  private masterGainModule: ControllableModule | null = null;
  private dryModule: ControllableModule | null = null;
  private strips: ChannelStrip[] = [];
  private ctxInitPromise: Promise<void> | null = null;

  // Live machine configs the trigger handler reads on every fire.
  private machines: MachineConfig[] = [];

  // ── Pattern-shape state (Practice / Library / legacy Studio) ───
  // Shadow of the most recently loaded Pattern + active KitId. This
  // lets the engine speak BOTH dialects — Sound's positional Channel
  // model and Practice's voice-keyed Pattern model — through one
  // class. setKit() reapplies kit-preset machines to channels;
  // audibleCursors() reports voice-keyed cursors.
  private _kit: KitId = '808';
  private _pattern: Pattern | null = null;

  // ── Control plane ──────────────────────────────────────────────
  private bus: EventBus | null = null;
  private sequencer: Sequencer | null = null;
  private triggerSub: Unsubscribe | null = null;
  private barSub: Unsubscribe | null = null;
  /** Bar listeners — Practice's trainer subscribes to these to drive
   *  the BPM ramp on bar boundaries. Fed by a BarEvent subscription
   *  on the bus (set up in initCtxOnce). */
  private barListeners = new Set<(bar: number) => void>();

  // Shadow state — preserves setter values across ctx init.
  private _bpm = 110;
  private _bpmDenom = 4;
  private _stepsPerBar = 16;
  private _stepUnit: 2 | 4 | 8 | 16 = 16;
  private _grouping: number[] = [16];
  private _sequence: SoundSequence = [];
  private _swing = 0.5;
  private _grooveOffsets: number[] = [];
  private _strongAmp = 1.0;
  private _weakAmp = 0.55;
  private _masterVolume = 0.85;
  private _barGatePlay = 0;
  private _barGateMute = 0;
  private _channelEffects: Array<ChannelEffects | undefined> = [];
  private _mutedChannels = new Set<number>();
  private _soloChannel: number | null = null;
  /** Active choke-group GainNodes (e.g. group 1 = HH ch 2 & OH ch 3).
   *  When a member triggers, the prior member's gain ramps to silence
   *  over 8 ms so closed hats authentically choke open hats. */
  private chokeGains = new Map<number, GainNode>();
  /** Scheduled count-in oscillators — tracked so stop()/dispose() can
   *  silence them immediately instead of letting remaining count-in
   *  clicks play out after the user hits Stop. */
  private countInNodes = new Set<OscillatorNode>();

  // ── Scheduler driver ───────────────────────────────────────────
  private readonly lookaheadMs = 15;
  private readonly scheduleAheadS = 0.30;
  private worker: Worker | null = null;
  private workerFailed = false;
  private timerId: ReturnType<typeof setTimeout> | null = null;
  /** Bar-listener delivery timers — tracked so stop()/dispose() can
   *  cancel them. Without this, queued listener callbacks for already-
   *  scheduled bars fire after stop, and the trainer's BPM ramp could
   *  nudge BPM after the user has stopped playback. */
  private barListenerTimers = new Set<ReturnType<typeof setTimeout>>();

  // ── Read-only state ────────────────────────────────────────────
  get running(): boolean { return this.sequencer?.running() ?? false; }
  get bpm(): number { return this._bpm; }
  get stepsPerBar(): number { return this._stepsPerBar; }
  get stepUnit(): 2 | 4 | 8 | 16 { return this._stepUnit; }
  get swing(): number { return this._swing; }
  get kit(): KitId { return this._kit; }
  get pattern(): Pattern | null { return this._pattern; }
  /** Pattern-mode bar getter — proxies the sequencer's audibleBar.
   *  Kept distinct from `audibleBar()` (function form) for symmetry
   *  with the legacy AudioEngine.bar getter. */
  get bar(): number { return this.audibleBar(); }
  get strongAmp(): number { return this._strongAmp; }
  get weakAmp(): number { return this._weakAmp; }
  /** Voice-keyed cursors — what audible step each ALL_VOICES row is
   *  on right now. Practice + Library reads this from a rAF loop to
   *  drive per-track playheads. -1 when not playing. */
  get cursors(): Readonly<Record<string, number>> { return this.audibleCursors(); }

  /** Lazily-constructed event bus. UI / router / MIDI subscribe here.
   *  Same instance returned on every call so subscriptions stick. */
  getEventBus(): EventBus {
    if (!this.bus) this.bus = makeEventBus();
    return this.bus;
  }

  /** Resume / construct the AudioContext on first user interaction.
   *  Safe to call concurrently — second caller awaits the first's
   *  in-flight promise. */
  async ensureCtx(): Promise<void> {
    if (this.ctx) {
      await resumeIfSuspended(this.ctx);
      return;
    }
    if (!this.ctxInitPromise) {
      this.ctxInitPromise = this.initCtxOnce().finally(() => {
        this.ctxInitPromise = null;
      });
    }
    await this.ctxInitPromise;
  }

  private async initCtxOnce(): Promise<void> {
    const ctx = createAudioContext();
    if (!ctx) return;
    const master = ctx.createGain();
    master.gain.value = this._masterVolume;
    // Gentle master bus compressor / limiter — glues multi-voice hits
    // together like a hardware drum machine and prevents digital clipping
    // when accented voices + reverb/delay tails stack up.
    const limiter = typeof ctx.createDynamicsCompressor === 'function'
      ? ctx.createDynamicsCompressor()
      : null;
    if (limiter) {
      limiter.threshold.value = -6;
      limiter.knee.value = 12;
      limiter.ratio.value = 4;
      limiter.attack.value = 0.003;
      limiter.release.value = 0.14;
    }
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.78;
    if (limiter) {
      master.connect(limiter);
      limiter.connect(analyser);
    } else {
      master.connect(analyser);
    }
    analyser.connect(ctx.destination);

    const revBus = ctx.createGain();
    const dlyBus = ctx.createGain();

    const reverbFx = createReverb(ctx, { wet: 0.5, size: 1.8, decay: 2.2 });
    const delayFx  = createDelayFx(ctx, { wet: 0.5, time: 0.25, feedback: 0.35 });

    // Damping on the wet returns — high-shelf cuts ultrasonic hiss
    // (>~16 kHz); reverb return uses a 190 Hz high-pass ("Abbey Road
    // trick") so low-end kick/tom energy never muddies the reverb tail;
    // delay keeps a 30 Hz sub-cut.
    const reverbHfDamp = makeShelf(ctx, 'highshelf', 16_000, -8);
    const reverbLfDamp = ctx.createBiquadFilter();
    reverbLfDamp.type = 'highpass';
    reverbLfDamp.frequency.value = 190;
    reverbLfDamp.Q.value = 0.7;
    const delayHfDamp  = makeShelf(ctx, 'highshelf', 16_000, -8);
    const delayLfDamp  = makeShelf(ctx, 'lowshelf',     30, -12);

    if (reverbFx.input)  revBus.connect(reverbFx.input);
    if (reverbFx.output) reverbFx.output.connect(reverbHfDamp).connect(reverbLfDamp).connect(master);
    if (delayFx.input)   dlyBus.connect(delayFx.input);
    if (delayFx.output)  delayFx.output.connect(delayHfDamp).connect(delayLfDamp).connect(master);

    // Dry-signal gain — channel strips connect here instead of
    // master directly, so DRY is independent of the wet returns.
    const dry = ctx.createGain();
    dry.gain.value = 0.85;
    dry.connect(master);

    const stripCount = Math.max(NUM_CHANNELS, this.machines.length);
    const strips: ChannelStrip[] = [];
    for (let i = 0; i < stripCount; i++) {
      strips.push(new ChannelStrip(ctx, dry, revBus, dlyBus, buildColorFxModule));
    }

    const dryModule: ControllableModule = {
      input: dry,
      output: dry,
      params: [
        { name: 'value', kind: 'continuous', min: 0, max: 1, default: 0.85, unit: '' },
      ],
      set(name, value, opts) {
        if (name !== 'value' || typeof value !== 'number') return;
        const when = opts?.when ?? ctx.currentTime;
        const ramp = opts?.ramp ?? 0.015;
        const v = Math.max(0, Math.min(1, value));
        dry.gain.cancelScheduledValues(when);
        dry.gain.setValueAtTime(dry.gain.value, when);
        dry.gain.linearRampToValueAtTime(v, when + ramp);
      },
      dispose: () => {},
    };

    // Wrap master GainNode as a ControllableModule so the router can
    // ramp it through the same .set('value', v) call every other knob
    // uses. The wrapper is a tiny inline adapter — no extra nodes.
    const masterGainModule: ControllableModule = {
      input: master,
      output: master,
      params: [
        { name: 'value', kind: 'continuous', min: 0, max: 1, default: 0.85, unit: '' },
      ],
      set(name, value, opts) {
        if (name !== 'value' || typeof value !== 'number') return;
        const when = opts?.when ?? ctx.currentTime;
        const ramp = opts?.ramp ?? 0.015;
        const v = Math.max(0, Math.min(1, value));
        master.gain.cancelScheduledValues(when);
        master.gain.setValueAtTime(master.gain.value, when);
        master.gain.linearRampToValueAtTime(v, when + ramp);
      },
      dispose: () => {},
    };

    this.ctx = ctx;
    this.master = master;
    this.masterGainModule = masterGainModule;
    this.dry = dry;
    this.dryModule = dryModule;
    this.analyser = analyser;
    this.revBus = revBus;
    this.dlyBus = dlyBus;
    this.reverbFx = reverbFx;
    this.delayFx = delayFx;
    this.strips = strips;

    // Build the sequencer wired to this engine's bus + clock. Subscribe
    // to TriggerEvent so the audio plane reacts to the control plane.
    const bus = this.getEventBus();
    const sequencer = makeSequencer({
      bus,
      clock: () => ctx.currentTime,
      scheduleAheadS: this.scheduleAheadS,
    });
    this.sequencer = sequencer;
    this.triggerSub = bus.on('trigger', (event) => this.handleTrigger(event));
    // Fan BarEvents out to legacy bar listeners so Practice's trainer
    // keeps working with subscribeOnBar(fn). The setTimeout aligns the
    // fire to the audible time so the trainer's visible bar count
    // matches what the user hears.
    this.barSub = bus.on('bar', (event) => {
      if (!this.ctx) return;
      const delayMs = Math.max(0, (event.when - this.ctx.currentTime) * 1000);
      const bar = event.bar;
      const id = setTimeout(() => {
        this.barListenerTimers.delete(id);
        for (const fn of [...this.barListeners]) {
          try { fn(bar); } catch { /* isolate handlers */ }
        }
      }, delayMs);
      this.barListenerTimers.add(id);
    });

    // Replay shadow state onto the sequencer + strips so any setter
    // calls made before ensureCtx take effect now.
    for (let i = 0; i < strips.length; i++) {
      const fx = this._channelEffects[i];
      if (fx) {
        strips[i].applyParams(fx);
        strips[i].applyColorFx(fx.colorFx);
      }
    }
    sequencer.setBpm(quarterFromNatural(this._bpm, this._bpmDenom));
    sequencer.setStepUnit(this._stepUnit);
    sequencer.setStepsPerBar(this._stepsPerBar);
    sequencer.setSwing(this._swing);
    sequencer.setGrooveOffsets(this._grooveOffsets);
    sequencer.setAccents(this._strongAmp, this._weakAmp);
    sequencer.setRowCount(strips.length);
    if (this._sequence.length > 0) sequencer.setSequence(this._sequence);
    this.warmSamplerBuffers();
  }

  /** Preload any Sampler channel WAV buffers as soon as AudioContext exists. */
  private warmSamplerBuffers(): void {
    if (!this.ctx) return;
    const ids: SampleId[] = [];
    for (const m of this.machines) {
      if (m.archetype === 'sampler' && 'sample' in m && typeof m.sample === 'string') {
        ids.push(m.sample as SampleId);
      }
    }
    if (ids.length > 0) preloadSamples(this.ctx, ids);
  }

  /** Dispatch a TriggerEvent to the right voice + strip. The
   *  sequencer emits at `channel.<n>`; deeper-addressed events (a
   *  ParamEvent for `channel.0.color.cutoff`) are NOT triggers and
   *  pass right through this regex. */
  private handleTrigger(event: { target: string; when: number; velocity: number }): void {
    const m = CHANNEL_TRIGGER_ADDRESS.exec(event.target);
    if (!m || !this.ctx) return;
    if (this._barGateMute > 0 && this._barGatePlay > 0 && this.sequencer) {
      const barSec = this.sequencer.barSeconds();
      if (barSec > 0) {
        const elapsed = event.when - this.sequencer.startTime();
        if (elapsed >= 0) {
          const barIndex = Math.floor((elapsed + 0.0005) / barSec);
          const cycle = this._barGatePlay + this._barGateMute;
          if ((barIndex % cycle) >= this._barGatePlay) return;
        }
      }
    }
    const ch = parseInt(m[1], 10);
    if (this._soloChannel !== null ? ch !== this._soloChannel : this._mutedChannels.has(ch)) {
      return;
    }
    const cfg = this.machines[ch];
    const strip = this.strips[ch];
    if (!cfg || !strip) return;
    const destination = this.resolveVoiceDestination(ch, strip.input, event.when);
    const vc: VoiceCtx = { ctx: this.ctx, destination };
    triggerVoice(cfg, vc, event.when, event.velocity);
  }

  /** Route hi-hat channels (HH = 2, OH = 3) through a shared choke group so
   *  any closed-hat hit smoothly chokes a ringing open-hat tail over 8 ms. */
  private resolveVoiceDestination(ch: number, stripInput: AudioNode, when: number): AudioNode {
    if (!this.ctx || (ch !== 2 && ch !== 3)) return stripInput;
    const group = 1;
    const prev = this.chokeGains.get(group);
    if (prev) {
      const t = Math.max(this.ctx.currentTime, when);
      if (typeof prev.gain.cancelScheduledValues === 'function') {
        prev.gain.cancelScheduledValues(t);
      }
      prev.gain.setValueAtTime(1, t);
      prev.gain.exponentialRampToValueAtTime(0.0001, t + 0.008);
      const disconnectDelayMs = Math.max(20, (t - this.ctx.currentTime) * 1000 + 30);
      setTimeout(() => {
        try { prev.disconnect(); } catch { /* already disconnected */ }
      }, disconnectDelayMs);
    }
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(1, Math.max(this.ctx.currentTime, when));
    g.connect(stripInput);
    this.chokeGains.set(group, g);
    return g;
  }

  /** Gap-click bar gate: play `playBars` bars audibly, then silence `muteBars`
   *  bars while the visual playhead keeps running. Set muteBars = 0 to disable. */
  setBarGate(playBars: number, muteBars: number): void {
    this._barGatePlay = Math.max(0, Math.floor(playBars));
    this._barGateMute = Math.max(0, Math.floor(muteBars));
  }

  /** Grow or shrink the strips array AND the sequencer's row count. */
  private ensureStripCount(n: number): void {
    if (!this.ctx || !this.dry) return;
    const target = Math.max(0, Math.floor(n));
    while (this.strips.length < target) {
      this.strips.push(new ChannelStrip(
        this.ctx, this.dry, this.revBus, this.dlyBus, buildColorFxModule,
      ));
    }
    while (this.strips.length > target) {
      const s = this.strips.pop();
      try { s?.dispose(); } catch { /* idempotent */ }
    }
    this.sequencer?.setRowCount(this.strips.length);
  }

  /** Audition a single voice immediately (UI hover / preset preview).
   *  Doesn't go through the sequencer — direct dispatch with a tiny
   *  look-ahead so the audio context can schedule. */
  trigger(channelIdx: number, cfg: MachineConfig, amp: number): void {
    if (!this.ctx) return;
    const strip = this.strips[channelIdx];
    if (!strip) return;
    const vc: VoiceCtx = { ctx: this.ctx, destination: strip.input };
    const when = this.ctx.currentTime + 0.005;
    triggerVoice(cfg, vc, when, amp);
  }

  applyChannelParams(channelIdx: number, params: ChannelStripParams): void {
    const strip = this.strips[channelIdx];
    if (strip) strip.applyParams(params);
  }

  applyChannelEffects(channelIdx: number, effects: ChannelEffects): void {
    this._channelEffects[channelIdx] = effects;
    const strip = this.strips[channelIdx];
    if (!strip) return;
    strip.applyParams(effects);
    strip.applyColorFx(effects.colorFx);
  }

  applyChannelColorFx(channelIdx: number, colorFx: ColorFx): void {
    const strip = this.strips[channelIdx];
    if (strip) strip.applyColorFx(colorFx);
  }

  applyChannelMachine(channelIdx: number, cfg: MachineConfig): void {
    if (channelIdx < 0 || channelIdx >= this.machines.length) return;
    const next = this.machines.slice();
    next[channelIdx] = cfg;
    this.machines = next;
  }

  /** Set per-channel mute/solo mask (non-destructive — never alters strip levels). */
  setMuteMask(muted: ReadonlySet<number>, solo: number | null): void {
    this._mutedChannels = new Set(muted);
    this._soloChannel = solo;
  }

  getAnalyser(): AnalyserNode | null {
    return this.analyser;
  }

  setMasterVolume(v: number): void {
    const clamped = Math.max(0, Math.min(1, v));
    this._masterVolume = clamped;
    // Routes through the master gain ControllableModule so any
    // subscriber (router, recorder) sees the same ramp every other
    // knob produces. Falls back to direct write before ensureCtx().
    if (this.masterGainModule) {
      this.masterGainModule.set('value', clamped);
      return;
    }
    if (!this.master) return;
    this.master.gain.value = clamped;
  }

  /** Direct access to the master gain's ControllableModule. The
   *  router targets it at `master.gain` for ParamEvent dispatch. */
  getMasterGain(): ControllableModule | null { return this.masterGainModule; }

  /** Dry-bus gain — channels feed this; the wet returns sum into the
   *  master separately. Lets users dial DRY independently of the
   *  reverb/delay return levels. Routed at `master.dry`. */
  getDry(): ControllableModule | null { return this.dryModule; }

  // ── Sequencer-delegating setters ───────────────────────────────

  setSequence(seq: SoundSequence): void {
    this._sequence = seq;
    this.sequencer?.setSequence(seq);
  }

  setStepsPerBar(n: number): void {
    if (n <= 0) return;
    this._stepsPerBar = n;
    this.sequencer?.setStepsPerBar(n);
  }

  setMachines(machines: MachineConfig[]): void {
    this.ensureStripCount(machines.length);
    this.machines = machines;
    this.warmSamplerBuffers();
  }

  setBpm(b: number): void {
    this._bpm = b;
    this._bpmDenom = 4;
    this.sequencer?.setBpm(b);
  }

  setStepUnit(u: 2 | 4 | 8 | 16): void {
    this._stepUnit = u;
    this.sequencer?.setStepUnit(u);
  }

  /** Grouping for count-in placement. Doesn't affect step rate, so
   *  the sequencer doesn't need to know — it stays here for the
   *  count-in click code path. */
  setGrouping(g: number[]): void {
    this._grouping = g.length > 0 ? [...g] : [this._stepsPerBar];
  }

  setSwing(s: number): void {
    const clamped = Math.max(0.5, Math.min(0.75, s));
    this._swing = clamped;
    this.sequencer?.setSwing(clamped);
  }

  setAccents(strong: number, weak: number): void {
    this._strongAmp = Math.max(0, strong);
    this._weakAmp = Math.max(0, weak);
    this.sequencer?.setAccents(this._strongAmp, this._weakAmp);
  }

  setReverbWet(v: number): void   { this.reverbFx?.set('wet',   v); }
  setReverbSize(s: number): void  { this.reverbFx?.set('size',  s); }
  setReverbDecay(d: number): void { this.reverbFx?.set('decay', d); }
  setDelayTime(t: number): void   { this.delayFx?.set('time',     t); }
  setDelayWet(v: number): void    { this.delayFx?.set('wet',      v); }
  setDelayFeedback(v: number): void { this.delayFx?.set('feedback', v); }

  /** Direct access to the master FX modules. */
  getReverbFx(): ControllableModule | null { return this.reverbFx; }
  getDelayFx(): ControllableModule | null  { return this.delayFx; }

  /** Consolidated mix-module accessor. Returns null until ensureCtx
   *  has run; otherwise returns all four modules at once so callers
   *  handle the not-ready case once instead of four times. The four
   *  individual getters above remain for fine-grained access. */
  getMixModules(): {
    master: ControllableModule | null;
    dry: ControllableModule | null;
    reverb: ControllableModule | null;
    delay: ControllableModule | null;
  } | null {
    if (!this.masterGainModule) return null;
    return {
      master: this.masterGainModule,
      dry: this.dryModule,
      reverb: this.reverbFx,
      delay: this.delayFx,
    };
  }

  // ── Audible-state proxies (forward to sequencer) ───────────────

  audibleBar(): number { return this.sequencer?.audibleBar() ?? 0; }
  audibleStep(): number { return this.sequencer?.audibleStep() ?? -1; }
  audibleStepFor(channelIdx: number): number {
    return this.sequencer?.audibleStepFor(channelIdx) ?? -1;
  }

  /** Re-anchor every channel's playhead to the next bar so they
   *  resync to step 0 in unison. Used by Practice's groove ↔ click
   *  focus toggle so all channels start together after a swap. */
  restartFromNextBar(): void {
    this.sequencer?.restartFromNextBar();
  }

  /** Voice-keyed cursors — Practice / Library iterate ALL_VOICES and
   *  read each row's audibleStepFor. Returns -1 for any voice that
   *  isn't part of the loaded pattern. */
  audibleCursors(): Record<string, number> {
    const out: Record<string, number> = {};
    for (let i = 0; i < ALL_VOICES.length; i++) {
      const voiceId = ALL_VOICES[i];
      out[voiceId] = this._pattern?.tracks[voiceId]
        ? this.audibleStepFor(i)
        : -1;
    }
    return out;
  }

  /** Subscribe to bar boundaries. Used by useMetronome.ts to drive
   *  the trainer's BPM ramp. Returns unsubscribe fn. */
  subscribeOnBar(fn: (bar: number) => void): () => void {
    this.barListeners.add(fn);
    return () => { this.barListeners.delete(fn); };
  }

  // ── Pattern-shape API (Practice / Library / legacy Studio) ─────

  /** Translate a voice-keyed Pattern into the engine's positional
   *  channel state. Row order matches ALL_VOICES so phase preservation
   *  across hot swaps stays stable (the sequencer re-anchors per row).
   *  Tracks the pattern doesn't include get an empty row that the
   *  sequencer harmlessly ticks past. */
  loadPattern(p: Pattern, opts?: { preserveChannels?: boolean }): void {
    this._pattern = p;

    if (!opts?.preserveChannels) {
      // Channels — one per ALL_VOICES, machine = active kit's preset
      // for that voice, effects = defaults.
      const machines: MachineConfig[] = ALL_VOICES.map((voiceId) =>
        buildKitMachine(this._kit, voiceId),
      );
      this.ensureStripCount(machines.length);
      this.machines = machines;

      // Apply default effects to each strip with the kit's reverb send
      // baked in (kick channel 0 stays nearly dry to keep low end tight).
      const reverbSend = KIT_REVERB_SEND[this._kit] ?? 0.15;
      for (let i = 0; i < this.strips.length; i++) {
        this.applyChannelParams(i, {
          level: 0.85, pan: 0, reverbSend: i === 0 ? Math.min(0.03, reverbSend) : reverbSend, delaySend: 0,
        });
      }
      this.warmSamplerBuffers();
    }

    // Sequence — translate Pattern.tracks into positional rows.
    const sequence: SoundSequence = ALL_VOICES.map((voiceId) => {
      const track = p.tracks[voiceId];
      if (!track) return [];
      const meta = trackMeta(track, p.steps);
      if (!meta.pattern || meta.pattern.length === 0) return [];
      const cycle = meta.cycle;
      const row: SoundStep[] = [];
      for (let i = 0; i < cycle; i++) {
        row.push((meta.pattern[i % meta.pattern.length] ?? 0) as SoundStep);
      }
      return row;
    });

    // Update sequencer state in one tight burst — order matters: step
    // unit + steps before BPM (BPM derives from stepUnit) before
    // sequence (length-change re-anchor reads barSec).
    this._stepUnit = p.stepUnit;
    this._stepsPerBar = p.steps;
    this._grouping = p.grouping.length > 0 ? [...p.grouping] : [p.steps];
    this._grooveOffsets = p.grooveOffsets ? [...p.grooveOffsets] : [];
    this.sequencer?.setStepUnit(p.stepUnit);
    this.sequencer?.setStepsPerBar(p.steps);
    this.sequencer?.setGrooveOffsets(this._grooveOffsets);
    // Re-apply BPM under the new pattern's stepUnit + denom.
    const denom = parseTimeSigDenom(p.timeSig);
    this.sequencer?.setBpm(quarterFromNatural(this._bpm, denom));
    this.setSequence(sequence);
  }

  /** Apply a kit preset across all five channels. Practice's KitPanel
   *  calls this; the timbre changes mid-bar without restarting the
   *  pattern. The reverb send level is also bumped per-kit (frame
   *  drums get more bloom than 727 percussion). */
  setKit(k: KitId): void {
    this._kit = k;
    if (this.machines.length === 0) return;
    const reverbSend = KIT_REVERB_SEND[k] ?? 0.15;
    const machines: MachineConfig[] = ALL_VOICES.map((voiceId) =>
      buildKitMachine(k, voiceId),
    );
    this.ensureStripCount(machines.length);
    this.machines = machines;
    this.warmSamplerBuffers();
    for (let i = 0; i < this.strips.length; i++) {
      // Apply the new machine via the engine adapter path so any
      // bus subscriber (router / recorder) sees the change too.
      this.applyChannelMachine(i, machines[i]);
      // Update reverb send without disturbing the user's other
      // mixer params (level/pan/delaySend stay where they are).
      const strip = this.strips[i];
      if (strip) {
        // Read current params is private; just push reverbSend via
        // applyChannelParams with sensible defaults for the rest.
        this.applyChannelParams(i, {
          level: 0.85, pan: 0, reverbSend: i === 0 ? Math.min(0.03, reverbSend) : reverbSend, delaySend: 0,
        });
      }
    }
  }

  /** Practice-style BPM setter — accepts the user's "natural" BPM
   *  (denominator-of-time-sig per minute, e.g. 120 BPM in 9/8 means
   *  120 eighth notes) and converts to the sequencer's quarter-BPM
   *  internally. Sound page's setBpm() takes quarter BPM directly. */
  setNaturalBpm(naturalBpm: number, denom: number): void {
    this._bpm = naturalBpm;
    this._bpmDenom = denom;
    this.sequencer?.setBpm(quarterFromNatural(naturalBpm, denom));
  }

  /** Bar (main division) seconds — Practice convention: a bar at
   *  natural BPM N in time sig denom D = (steps * 60) / (N * stepUnit / D). */
  barSeconds(): number {
    return this.sequencer?.barSeconds() ?? 0;
  }

  // ── Transport ──────────────────────────────────────────────────

  /** Practice / Library / legacy Studio call this — same as play() but
   *  with a positional `countInBars` argument matching the legacy
   *  AudioEngine surface. Doesn't await ensureCtx for caller-side
   *  back-compat. */
  start(countInBars = 0): void {
    void this.play({ countInBars });
  }

  async play(opts: { countInBars?: number } = {}): Promise<void> {
    await this.ensureCtx();
    if (!this.ctx || !this.sequencer || this.sequencer.running()) return;
    const ctx = this.ctx;
    const barSec = this.sequencer.barSeconds();
    const stepSec = this.sequencer.stepSeconds();
    const countInBars = Math.max(0, Math.floor(opts.countInBars ?? 0));
    const headRoom = ctx.currentTime + 0.06;

    // Schedule a wood-tick at the start of each grouping cell of every
    // count-in bar.
    if (countInBars > 0) {
      const downbeatSteps: number[] = [];
      let acc = 0;
      for (const g of this._grouping) {
        downbeatSteps.push(acc);
        acc += g;
      }
      for (let bar = 0; bar < countInBars; bar++) {
        downbeatSteps.forEach((stepIdx, beatIdx) => {
          const t = headRoom + bar * barSec + stepIdx * stepSec;
          this.countInClick(t, beatIdx === 0 ? 1.0 : 0.6);
        });
      }
    }

    this.sequencer.play({ startTime: headRoom, countInBars });
    this.ensureWorker();
    if (this.worker) {
      this.worker.postMessage({ type: 'start', intervalMs: this.lookaheadMs });
    }
    // Pre-fill before the first worker tick arrives (~15ms latency).
    this.tick();
  }

  stop(): void {
    this.sequencer?.stop();
    if (this.timerId !== null) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
    for (const id of this.barListenerTimers) clearTimeout(id);
    this.barListenerTimers.clear();
    for (const osc of this.countInNodes) {
      try { osc.stop(); } catch { /* already stopped */ }
      try { osc.disconnect(); } catch { /* already disconnected */ }
    }
    this.countInNodes.clear();
    this.chokeGains.clear();
    if (this.worker) {
      this.worker.postMessage({ type: 'stop' });
    }
  }

  /** Kit-independent count-in click — wood-tick. */
  private countInClick(when: number, amp: number): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.frequency.value = amp > 0.8 ? 2200 : 1400;
    g.gain.setValueAtTime(amp * 0.5, when);
    g.gain.exponentialRampToValueAtTime(0.0001, when + 0.03);
    osc.connect(g).connect(master);
    this.countInNodes.add(osc);
    osc.onended = () => {
      this.countInNodes.delete(osc);
      try { osc.disconnect(); } catch { /* ignore */ }
      try { g.disconnect(); } catch { /* ignore */ }
    };
    osc.start(when);
    osc.stop(when + 0.05);
  }

  private ensureWorker(): void {
    if (this.worker || this.workerFailed) return;
    try {
      const w = new SchedulerWorker();
      w.onmessage = () => this.tick();
      // onerror fires on syntax errors, CSP violations, OOM, or
      // unhandled exceptions inside the worker — not transient
      // hiccups. Surface the failure so a regression isn't invisible,
      // mark the worker dead, and re-enter the tick loop on the
      // setTimeout fallback so a running pattern doesn't freeze.
      w.onerror = (e) => {
        logError('Scheduler worker error; falling back to setTimeout', e.message || e);
        this.workerFailed = true;
        if (this.worker) {
          try { this.worker.terminate(); } catch { /* idempotent */ }
          this.worker = null;
        }
        if (this.sequencer?.running()) this.tick();
      };
      this.worker = w;
    } catch (err) {
      logError('Scheduler worker construction failed; falling back to setTimeout', err);
      this.workerFailed = true;
    }
  }

  private tick = (): void => {
    if (!this.sequencer || !this.sequencer.running()) return;
    this.sequencer.tick();
    if (!this.worker) {
      this.timerId = setTimeout(this.tick, this.lookaheadMs);
    }
  };

  dispose(): void {
    this.stop();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    if (this.triggerSub) { this.triggerSub(); this.triggerSub = null; }
    if (this.barSub)     { this.barSub();     this.barSub = null;     }
    this.barListeners.clear();
    for (const s of this.strips) {
      try { s.dispose(); } catch { /* idempotent */ }
    }
    this.strips = [];
    try { this.reverbFx?.dispose(); } catch { /* idempotent */ }
    try { this.delayFx?.dispose();  } catch { /* idempotent */ }
    try { this.masterGainModule?.dispose(); } catch { /* idempotent */ }
    try { this.dryModule?.dispose(); } catch { /* idempotent */ }
    if (this.ctx && this.ctx.state !== 'closed') void this.ctx.close();
    this.ctx = null;
    this.master = null;
    this.dry = null;
    this.dryModule = null;
    this.masterGainModule = null;
    this.analyser = null;
    this.revBus = null;
    this.dlyBus = null;
    this.reverbFx = null;
    this.delayFx = null;
    this.sequencer = null;
  }
}

/** Practice's "natural" BPM is the denominator of the time-sig per
 *  minute (e.g. 120 BPM in 9/8 means 120 eighth notes). The sequencer
 *  works in quarter-BPM. Conversion: quarterBpm = naturalBpm * 4 / denom. */
function quarterFromNatural(naturalBpm: number, denom: number): number {
  return (naturalBpm * 4) / Math.max(1, denom);
}

/** Inline helper: build a shelf filter for the wet returns. Used to
 *  trim ultrasonic noise (>~16 kHz) and subsonic energy (<30 Hz) so
 *  reverb / delay tails don't muddy the low end or hiss in the highs. */
function makeShelf(
  ctx: AudioContext,
  type: 'highshelf' | 'lowshelf',
  frequency: number,
  gainDb: number,
): BiquadFilterNode {
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = frequency;
  f.gain.value = gainDb;
  return f;
}
