// Sound page — phase 1 v2: 5 channels visible at once, circular
// knobs for synth + per-channel mixer (level / pan / sends),
// audition triggers, ASDFG/QWERT keyboard.

import { useCallback, useEffect, useRef, useState } from 'react';
import { SoundEngine, type SoundSequence, type SoundStep } from '../../audio/runtime/sound-engine';
import { exportStudioWavLoop } from '../../audio/exportWav';
import { useSession } from '../../modules/session';
import { useT } from '../../i18n';
import {
  ALL_KITS,
  ALL_VOICES,
  KIT_GROUPS,
  KIT_LABELS,
  isBuiltInPattern,
  isSavedUserPattern,
  patternSourceKind,
  type KitId,
} from '../../patterns/types';
import { PATTERNS } from '../../patterns/seed';
import { createFresh808Pattern, rescaleSteps } from '../../patterns/freshPattern';
import { buildKitMachine } from '../../audio/runtime/kit-presets';
import { defaultChannelEffects } from '../../patterns/types-sound';
import {
  VOICE_MACHINES,
  type VoiceArchetypeId,
} from '../../audio/machines/registry';
import {
  type Channel,
  type ColorFx,
  type SoundKit,
} from '../../patterns/types-sound';
import {
  saveSoundKit,
  listSoundKits,
  deleteSoundKit,
} from '../../lib/db';
import {
  saveStudioPattern,
  loadStudioPattern,
  listStudioPatterns,
  deleteStudioPattern,
  buildUserPatternView,
  defaultMetadata,
  nextPatternName,
} from '../../modules/pattern-store';
import type { StudioPattern, StudioPatternListItem } from '../../modules/pattern-store';
import type { Genre, RegionId } from '../../patterns/types';
import { getMasterVolume, readStorage, setMasterVolume as persistMasterVolume, writeStorage } from '../../lib/storage';
import { SpectrumAnalyzer } from './SpectrumAnalyzer';
import { BpmInput } from '../../components/BpmInput';
import { PatternStage, type GridView } from '../../components/PatternStage';
import {
  GENRE_OPTIONS,
  MAX_CHANNELS,
  REGION_OPTIONS,
  SOUND_METERS,
  defaultColorFx,
  emptySequence,
  kebabId,
  meterFromPattern,
  resizeSequence,
  sequenceFromPattern,
  shortFor,
  sumGroup,
  tracksFromSequence,
  type MeterPreset,
} from './studioHelpers';
import { GroupingTextEditor } from './StudioControls';
import { MasterFxDetails } from './MasterFxDetails';
import { ChannelStripCard } from './ChannelStripCard';

interface SoundProps {
  /** Shared engine from App.tsx — must be the same instance every
   *  other mode uses so cross-tab session state stays consistent. */
  engine: SoundEngine;
  /** Optional: when set, the Sound page auto-loads that soundPattern on
   *  mount (or when the id changes). Used by Practice's "saved sounds"
   *  cross-tab handoff so a single click takes the user from "discover"
   *  → "play in Sound." Cleared by the parent after consumption so a
   *  subsequent navigation back doesn't re-load. */
  initialSoundPatternId?: string | null;
  onConsumedInitial?: () => void;
  /** Notify App to refresh user-pattern cache after a save or delete. */
  onSavedPatternsChanged?: () => void;
  /** Return directly to Practice while keeping playback & sounds live. */
  onOpenPractice?: () => void;
}

export function Sound({ engine, initialSoundPatternId, onConsumedInitial, onSavedPatternsChanged, onOpenPractice }: SoundProps) {
  const t = useT();
  // App.tsx owns engine lifecycle; Sound is a viewer/editor of the
  // shared engine state. Disposal happens at App unmount.
  const session = useSession();

  // Modular control plane is owned by App's ModeShell — router +
  // master + per-channel adapters live there so input-mapped events
  // (MIDI tab, automation) drive audio regardless of which mode is
  // mounted. Sound just emits ParamEvents on engine.getEventBus().

  // Channels live in the session — labels, machine configs, color
  // FX, level/pan/sends ride with the user across tabs. setChannels
  // accepts the same (Channel[] | (prev) => Channel[]) signature
  // existing handlers use; internally it forwards to session.
  //
  // sessionRef keeps setChannels' identity stable across renders so
  // every per-knob useCallback that depends on it can leave its
  // deps array clean. session.channels is read at call time (always
  // fresh) via the ref, not via closure.
  const channels = session.channels;
  // Mirror session into a ref via effect (React 19's purity lint
  // forbids ref writes during render). The first call to
  // setChannels before the effect runs will see the initial session
  // — fine because both are the SessionProvider's first render.
  const sessionRef = useRef(session);
  useEffect(() => { sessionRef.current = session; }, [session]);
  const setChannels = useCallback(
    (updaterOrValue: Channel[] | ((prev: Channel[]) => Channel[])) => {
      const cur = sessionRef.current;
      const next = typeof updaterOrValue === 'function'
        ? updaterOrValue(cur.channels.slice())
        : updaterOrValue;
      cur.setChannels(next);
    },
    [],
  );
  // Sequence seeded from session.pattern on mount so Practice→Sound
  // lands on the same beats. Hydration effect below keeps it in
  // sync when session.pattern changes externally.
  const [sequence, setSequence] = useState<SoundSequence>(
    () => sequenceFromPattern(session.pattern, session.channels.length),
  );
  // BPM flows through the session — natural BPM (denominator-based)
  // is the same convention Practice uses. session.bpm = 276 in
  // Practice → Sound's BPM field reads 276 too. setBpm pushes to
  // session, which converts to quarter-BPM internally and forwards
  // to the engine via setNaturalBpm.
  const bpm = session.bpm;
  const setBpm = session.setBpm;
  const [isPlaying, setIsPlaying] = useState(() => engine.running);
  const [currentStep, setCurrentStep] = useState(-1);
  const [currentBar, setCurrentBar] = useState(0);
  // Per-row cursors — each polyrhythm channel can be on a different
  // step. Refilled every frame from engine.audibleStepFor(i). When all
  // channels are at main rate every entry equals currentStep.
  const [rowCursors, setRowCursors] = useState<number[]>([]);
  // Initial meter / grouping seeded from session.pattern so
  // tab-switching from Practice / Library lands on the SAME pattern
  // shape Sound was just hearing. session.pattern is always present
  // (SessionProvider seeds it on mount).
  const [meter, setMeter] = useState<MeterPreset>(() => meterFromPattern(session.pattern));
  const [grouping, setGrouping] = useState<number[]>(() => session.pattern.grouping.slice());
  const stepsPerBar = sumGroup(grouping);

  // Pattern persistence — name + last-saved id (`null` until first save).
  // savedId is preserved across edits so a re-Save updates in place
  // rather than creating a duplicate. Declared before the session-sync
  // effects so React 19's compiler sees every setter declared in order.
  const [name, setName] = useState(() => session.pattern.name || 'New Pattern');
  const [savedId, setSavedId] = useState<string | null>(
    () => (isSavedUserPattern(session.pattern) ? session.pattern.id : null),
  );
  const [savedList, setSavedList] = useState<StudioPatternListItem[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [exportingWav, setExportingWav] = useState(false);
  const [studioTray, setStudioTray] = useState<'presets' | 'mix' | 'info' | null>(null);
  const toggleTray = useCallback((tab: 'presets' | 'mix' | 'info') => {
    setStudioTray((cur) => (cur === tab ? null : tab));
  }, []);
  // Pattern-shape metadata that ships with each save into IDB so the
  // pattern shows up in Library alongside seeds. Defaults are
  // intentionally generic; the user can refine via the metadata
  // disclosure under the pattern name. defaultKit defaults to '808'
  // for fresh patterns; a load fills it from the saved record.
  const [defaultKit, setDefaultKitState] = useState<KitId>('808');
  const [patternRegion, setPatternRegion] = useState<RegionId>('electronic-western');
  const [patternGenre, setPatternGenre] = useState<Genre>('popular');
  const [patternTags, setPatternTags] = useState<string[]>(['user-saved']);
  const [patternStory, setPatternStory] = useState<string>('');
  const [swingable, setSwingable] = useState<boolean>(false);

  // Hydrate Sound's local state from session.pattern whenever the
  // session swaps pattern (Library load, Practice handoff). The
  // session.pattern reference also changes on cell edits made in
  // OTHER tabs — Sound mirrors those too. To prevent a feedback
  // loop with Sound's outbound writes, we track the last-mirrored
  // session.pattern via a ref + skip when Sound itself just wrote.
  const lastSessionPatternRef = useRef(session.pattern);
  const ignoreNextSessionRef = useRef(false);
  const lastPushedRef = useRef<{
    sequence: SoundSequence; grouping: number[]; stepUnit: 2 | 4 | 8 | 16;
  }>({ sequence, grouping, stepUnit: meter.stepUnit });
  useEffect(() => {
    if (lastSessionPatternRef.current === session.pattern) return;
    const prevPat = lastSessionPatternRef.current;
    lastSessionPatternRef.current = session.pattern;
    // Always keep Studio's name + savedId in lockstep with session.pattern
    // (covers Library → Studio handoffs, auto-detach to "New Pattern" on
    // edit, and Practice ↔ Studio tab switches).
    setName(session.pattern.name || 'New Pattern');
    setSavedId(isSavedUserPattern(session.pattern) ? session.pattern.id : null);
    if (prevPat.builtIn && !session.pattern.builtIn) {
      const md = defaultMetadata();
      setPatternRegion(md.region);
      setPatternGenre(md.genre);
      setPatternTags(['custom']);
      setPatternStory('');
    }
    if (ignoreNextSessionRef.current) {
      ignoreNextSessionRef.current = false;
      return;
    }
    const nextMeter = meterFromPattern(session.pattern);
    const nextGrouping = session.pattern.grouping.slice();
    const nextSeq = sequenceFromPattern(session.pattern, session.channels.length);
    lastPushedRef.current = { sequence: nextSeq, grouping: nextGrouping, stepUnit: nextMeter.stepUnit };
    setMeter(nextMeter);
    setGrouping(nextGrouping);
    setSequence(nextSeq);
  }, [session.pattern, session.channels.length]);

  // Outbound: Sound's local edits to sequence + grouping + meter
  // flow back into session.pattern so other tabs see them. Skips
  // the first render (initial state matches session) and any time
  // the sequence/grouping/meter values match what session already
  // has — avoids a feedback loop when the inbound effect just set
  // them.
  useEffect(() => {
    const stepUnit = meter.stepUnit;
    const groupingStr = grouping.join(',');
    const last = lastPushedRef.current;
    // Cheap dirty check: if everything matches the last push (including
    // initial mount), skip so opening Studio never marks the pattern
    // dirty or re-pushes to the engine unnecessarily.
    if (last.stepUnit === stepUnit
        && last.grouping.join(',') === groupingStr
        && last.sequence === sequence) return;
    // Build the next pattern shape and push to session. Identity
    // comparison via lastPushedRef means a Sound→session→Sound
    // round-trip terminates after one cycle.
    const nextTracks = tracksFromSequence(sequence);
    const nextSteps = stepsPerBar;
    const nextGrouping = grouping.slice();
    const denomFromMeter = meter.label.includes('/') ? Number(meter.label.split('/')[1]) : 4;
    const nextTimeSig = `${nextSteps * (stepUnit / denomFromMeter)}/${denomFromMeter}`;
    ignoreNextSessionRef.current = true;
    session.setPattern((prev) => ({
      ...prev,
      tracks: nextTracks,
      steps: nextSteps,
      stepUnit,
      grouping: nextGrouping,
      timeSig: meter.label.includes('/') ? meter.label : nextTimeSig,
    }));
    lastPushedRef.current = { sequence, grouping: nextGrouping, stepUnit };
  }, [sequence, grouping, meter, stepsPerBar, session]);
  const [viewMode, setViewModeState] = useState<GridView>(
    () => (readStorage('bf_view') as GridView) || 'circular',
  );
  const setViewMode = useCallback((v: GridView) => {
    setViewModeState(v);
    writeStorage('bf_view', v);
  }, []);

  // Kit persistence — separate from pattern; "kit" = the channel
  // palette only (machine configs + per-channel mixer + colour FX).
  // One kit can power many patterns; loading a kit only swaps channels.
  const [kitName, setKitName] = useState('My Ensemble');
  // Spectrum analyser is power-user kit. Off by default — keeps the
  // hero clean for the curious explorer; one click to bring it back
  // when sound-design needs the visual feedback. Persisted per user.
  const [showSpectrum, setShowSpectrum] = useState<boolean>(
    () => readStorage('bf_sound_spectrum') === '1',
  );
  useEffect(() => {
    writeStorage('bf_sound_spectrum', showSpectrum ? '1' : '0');
  }, [showSpectrum]);
  const [savedKitId, setSavedKitId] = useState<string | null>(null);
  const [savedKitList, setSavedKitList] = useState<SoundKit[]>([]);

  // Feel + master state. Swing, accents, and master FX live in Session
  // so switching Studio ↔ Practice never resets the user's sound.
  const [countInBars, setCountInBars] = useState(0);
  // Session stores swing as 0..100 slider (50 = straight); Studio's UI
  // works in engine units (0.5..0.84). Convert cleanly both ways.
  const swing = 0.5 + ((session.swing - 50) / 100) * 0.34;
  const setSwing = useCallback((v: number) => {
    const slider = Math.round(50 + ((v - 0.5) / 0.34) * 100);
    sessionRef.current.setSwing(slider);
  }, []);
  const strongAmp = session.strong / 100;
  const setStrongAmp = useCallback((v: number) => {
    sessionRef.current.setStrong(Math.round(v * 100));
  }, []);
  const weakAmp = session.weak / 100;
  const setWeakAmp = useCallback((v: number) => {
    sessionRef.current.setWeak(Math.round(v * 100));
  }, []);
  // Two-axis master mix:
  //   masterVolume → master.gain (post-everything output level, top-of-Studio slider)
  //   dryLevel     → master.dry  (dry-bus gain — independent of wet returns)
  const [masterVolume, setMasterVolumeState] = useState(() => getMasterVolume());
  const setMasterVolume = useCallback((v: number) => {
    setMasterVolumeState(v);
    persistMasterVolume(v);
  }, []);
  const {
    dryLevel, reverbWet, reverbSize, reverbDecay,
    delayWet, delayTime, delayFeedback,
  } = session.masterMix;
  const setDryLevel = useCallback((v: number) => sessionRef.current.setMasterMix({ dryLevel: v }), []);
  const setReverbWet = useCallback((v: number) => sessionRef.current.setMasterMix({ reverbWet: v }), []);
  const setReverbSize = useCallback((v: number) => sessionRef.current.setMasterMix({ reverbSize: v }), []);
  const setReverbDecay = useCallback((v: number) => sessionRef.current.setMasterMix({ reverbDecay: v }), []);
  const setDelayWet = useCallback((v: number) => sessionRef.current.setMasterMix({ delayWet: v }), []);
  const setDelayTime = useCallback((v: number) => sessionRef.current.setMasterMix({ delayTime: v }), []);
  const setDelayFeedback = useCallback((v: number) => sessionRef.current.setMasterMix({ delayFeedback: v }), []);

  // Hydrate the saved lists on mount + after every save/delete. The
  // mount effect uses promise-then form so setState lands in a
  // microtask (React-19's set-state-in-effect rule rejects an inline
  // setState even via an awaited helper). Save/delete handlers can
  // still call refresh* directly — that runs outside an effect.
  const refreshSavedList = useCallback(async () => {
    try {
      const list = await listStudioPatterns();
      setSavedList(list);
    } catch { /* IDB unavailable — keep silent, list stays empty */ }
  }, []);
  const refreshSavedKitList = useCallback(async () => {
    try {
      const list = await listSoundKits();
      setSavedKitList(list);
    } catch { /* IDB unavailable */ }
  }, []);
  useEffect(() => {
    let active = true;
    listStudioPatterns()
      .then((list) => {
        if (!active) return;
        setSavedList(list);
        // Bump the default name AFTER savedList loads so a fresh editor
        // starts at Pattern #N+1 instead of #1 when the user already
        // has saves. Only nudge if the user hasn't typed yet (still
        // showing a stock 'Pattern #N' default + no savedId).
        setName((prev) => {
          if (savedId) return prev;
          if (!/^Pattern #\d+$/.test(prev)) return prev;
          return nextPatternName(list.map((p) => p.name));
        });
      })
      .catch(() => { /* IDB unavailable */ });
    listSoundKits()
      .then((list) => { if (active) setSavedKitList(list); })
      .catch(() => { /* IDB unavailable */ });
    return () => { active = false; };
    // savedId / setName intentionally omitted — this effect runs once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto-clear toasts after 1.8s. The toast value drives the effect so
  // setting a NEW toast resets the timer.
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 1800);
    return () => clearTimeout(t);
  }, [toast]);

  // Refs so the keyboard handler reads the latest channels without
  // re-binding the listener on every channel change.
  const channelsRef = useRef(channels);
  useEffect(() => { channelsRef.current = channels; }, [channels]);

  // Push channel mixer params + machine configs to the engine on
  // any channel change. The scheduler reads `machines` at trigger time,
  // so knob tweaks during playback show up on the next step they fire.
  useEffect(() => {
    void engine.ensureCtx().then(() => {
      channels.forEach((c, i) => engine.applyChannelEffects(i, c.effects));
      engine.setMachines(channels.map((c) => c.machine));
    });
  }, [engine, channels]);

  // Per-channel adapter registrations live in ModeShell — see comment
  // on the router setup above.

  // Push sequence + stepUnit + grouping + feel/master to the engine.
  // Each useEffect tracks a single state slice so we don't resend
  // everything on a single-knob tweak. BPM pushed by SessionProvider
  // — Sound's `bpm` is just session.bpm so a separate effect would
  // duplicate work.
  useEffect(() => { engine.setSequence(sequence); }, [engine, sequence]);
  useEffect(() => { engine.setStepUnit(meter.stepUnit); }, [engine, meter.stepUnit]);
  useEffect(() => { engine.setStepsPerBar(stepsPerBar); }, [engine, stepsPerBar]);
  useEffect(() => { engine.setGrouping(grouping); }, [engine, grouping]);
  useEffect(() => { engine.setSwing(swing); }, [engine, swing]);
  useEffect(() => { engine.setAccents(strongAmp, weakAmp); }, [engine, strongAmp, weakAmp]);
  // Master / reverb / delay knobs now flow through the bus + router:
  // the slider's React state is the canonical UI value; an effect
  // emits a ParamEvent; the router resolves master.gain.value et al
  // to the engineMasterGain / engineReverb / engineDelay adapters,
  // which call the existing engine setters. Same audio path, but the
  // event stream is observable for MIDI-out, recording, automation.
  useEffect(() => {
    engine.getEventBus().emit({ type: 'param', target: 'master.gain.value', value: masterVolume });
  }, [engine, masterVolume]);
  useEffect(() => {
    engine.getEventBus().emit({ type: 'param', target: 'master.dry.value', value: dryLevel });
  }, [engine, dryLevel]);
  useEffect(() => {
    engine.getEventBus().emit({ type: 'param', target: 'master.reverb.wet', value: reverbWet });
  }, [engine, reverbWet]);
  useEffect(() => {
    engine.getEventBus().emit({ type: 'param', target: 'master.reverb.size', value: reverbSize });
  }, [engine, reverbSize]);
  useEffect(() => {
    engine.getEventBus().emit({ type: 'param', target: 'master.reverb.decay', value: reverbDecay });
  }, [engine, reverbDecay]);
  useEffect(() => {
    engine.getEventBus().emit({ type: 'param', target: 'master.delay.wet', value: delayWet });
  }, [engine, delayWet]);
  useEffect(() => {
    engine.getEventBus().emit({ type: 'param', target: 'master.delay.time', value: delayTime });
  }, [engine, delayTime]);
  useEffect(() => {
    engine.getEventBus().emit({ type: 'param', target: 'master.delay.feedback', value: delayFeedback });
  }, [engine, delayFeedback]);

  // Drive the visual playhead + bar counter from audible* getters —
  // what's playing NOW, not what's queued 300ms ahead. Frame loop
  // only runs while playing; the resets on stop happen in onPlayToggle
  // (avoids the React-19 setState-in-effect-body lint).
  // channels.length is in deps so when channels add/remove the loop
  // re-binds with the right rowCursors length.
  useEffect(() => {
    if (!isPlaying) return;
    let raf = 0;
    const channelCount = channels.length;
    const loop = () => {
      setCurrentStep(engine.audibleStep());
      setCurrentBar(engine.audibleBar());
      const cursors: number[] = new Array(channelCount);
      for (let i = 0; i < channelCount; i++) cursors[i] = engine.audibleStepFor(i);
      setRowCursors(cursors);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [engine, isPlaying, channels.length]);

  const trigger = useCallback(async (idx: number, amp = 1.0) => {
    await engine.ensureCtx();
    const ch = channelsRef.current[idx];
    if (ch) {
      // Re-apply effects right before trigger so any in-flight knob
      // tweak is honored on the very next hit.
      engine.applyChannelEffects(idx, ch.effects);
      engine.trigger(idx, ch.machine, amp);
    }
  }, [engine]);

  const onPlayToggle = useCallback(async () => {
    if (isPlaying) {
      engine.stop();
      setIsPlaying(false);
      setCurrentStep(-1);
      setCurrentBar(0);
      setRowCursors([]);
    } else {
      await engine.play({ countInBars });
      setIsPlaying(true);
    }
  }, [engine, isPlaying, countInBars]);

  // Cycle a cell: 0 → 2 (strong) → 1 (weak/ghost) → 0. First click puts
  // an audible accent down — that's the "useful" gesture. Second click
  // demotes to a ghost; third click clears. Mirrors Studio's order so
  // muscle memory carries.
  const onToggleCell = useCallback((rowIdx: number, stepIdx: number) => {
    setSequence((prev) => prev.map((row, r) => {
      if (r !== rowIdx) return row;
      return row.map((v, s) => {
        if (s !== stepIdx) return v;
        return (v === 0 ? 2 : v === 2 ? 1 : 0) as SoundStep;
      });
    }));
  }, []);

  const onClear = useCallback(() => {
    setSequence(emptySequence(stepsPerBar));
  }, [stepsPerBar]);

  // Switch meter or grid definition (×2 / ÷2) — rescales each row so
  // doubling/halving definition keeps every hit on its exact beat.
  const onMeterChange = useCallback((m: MeterPreset, rescale?: 'double' | 'halve') => {
    const targetSteps = sumGroup(m.grouping);
    setMeter(m);
    setGrouping([...m.grouping]);
    setSequence((prev) => (
      rescale
        ? prev.map((row) => rescaleSteps(row, targetSteps, rescale))
        : resizeSequence(prev, targetSteps)
    ));
  }, []);

  // Permutation picker — keep stepsPerBar but reorder the additive
  // groups. The sequence cells stay where they are (positionally); the
  // visual coloring + downbeats shift to the new boundaries.
  const onGroupingChange = useCallback((g: number[]) => {
    setGrouping([...g]);
  }, []);

  // Free-form grouping editor commit handler — re-sizes sequence rows
  // when the sum changes so engine + grid stay in sync. Same parsing
  // semantics as Studio.
  const onGroupingTextApply = useCallback((parts: number[]) => {
    if (parts.length === 0) return;
    setGrouping([...parts]);
    const newSum = parts.reduce((a, b) => a + b, 0);
    if (newSum !== stepsPerBar) {
      setSequence((prev) => resizeSequence(prev, newSum));
    }
  }, [stepsPerBar]);

  // Tap-tempo state. Sliding 2-second window of taps; BPM is the
  // average over the most recent 2..N intervals. Lives in a ref so it
  // doesn't trigger re-renders, and so successive taps can read the
  // latest array without stale-closure issues.
  const tapTimes = useRef<number[]>([]);
  const onTap = useCallback(() => {
    const now = performance.now();
    tapTimes.current = tapTimes.current.filter((t) => now - t < 2000);
    tapTimes.current.push(now);
    const taps = tapTimes.current;
    if (taps.length < 2) return;
    let sum = 0;
    for (let i = 1; i < taps.length; i++) sum += taps[i] - taps[i - 1];
    const avgInterval = sum / (taps.length - 1);
    const candidate = Math.round(60000 / avgInterval);
    if (candidate >= 30 && candidate <= 300) setBpm(candidate);
  }, [setBpm]);

  // Save / load / delete handlers. Each `save` either creates a new
  // pattern (no savedId) or updates the current one (preserves
  // createdAt). loadSavedPattern fully replaces editor state — name,
  // bpm, meter, channels, sequence — and resets the playhead.
  const onSave = useCallback(async () => {
    const trimmed = name.trim() || nextPatternName(savedList.map((p) => p.name));
    const now = Date.now();
    let id = savedId ?? kebabId(trimmed);
    // Never collide with a built-in Library pattern ID.
    if (!savedId && PATTERNS.some((p) => p.id === id)) {
      id = `${id}-${now.toString(36).slice(-4)}`;
    }
    const existing = savedId ? savedList.find((p) => p.id === savedId) : undefined;
    const studio: StudioPattern = {
      id,
      name: trimmed,
      bpm,
      stepUnit: meter.stepUnit,
      grouping: [...grouping],
      sequence: sequence.map((row) => [...row]),
      channels: channels.map((c) => ({
        label: c.label,
        machine: { ...c.machine },
        effects: { ...c.effects, colorFx: { ...c.effects.colorFx } },
      })),
      countInBars, swing, strongAmp, weakAmp,
      reverbWet, reverbSize, reverbDecay,
      delayWet, delayTime, delayFeedback,
      region: patternRegion,
      genre: patternGenre,
      tags: [...patternTags],
      story: patternStory,
      defaultKit,
      swingable,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    try {
      await saveStudioPattern(studio);
      const savedView = buildUserPatternView(studio);
      ignoreNextSessionRef.current = true;
      session.commitSavedPattern(savedView);
      onSavedPatternsChanged?.();
      setSavedId(id);
      setName(trimmed);
      setToast(savedId ? 'Updated' : 'Saved');
      await refreshSavedList();
    } catch {
      setToast('Save failed');
    }
  }, [
    name, savedId, savedList, bpm, meter, grouping, sequence, channels,
    countInBars, swing, strongAmp, weakAmp,
    reverbWet, reverbSize, reverbDecay,
    delayWet, delayTime, delayFeedback,
    defaultKit, patternRegion, patternGenre, patternTags, patternStory, swingable,
    session, onSavedPatternsChanged, refreshSavedList,
  ]);

  const applyStudioPattern = useCallback((s: StudioPattern) => {
    if (isPlaying) {
      engine.stop();
      setIsPlaying(false);
      setCurrentStep(-1);
    }
    const matchedPreset = SOUND_METERS.find(
      (m) =>
        m.stepUnit === s.stepUnit &&
        m.grouping.length === s.grouping.length &&
        m.grouping.every((v, i) => v === s.grouping[i]),
    );
    const nextMeter: MeterPreset = matchedPreset ?? {
      label: `${sumGroup(s.grouping) * (s.stepUnit / 4)}/${s.stepUnit}`,
      grouping: [...s.grouping],
      stepUnit: s.stepUnit,
    };
    const nextGrouping = [...s.grouping];
    const nextSeq: SoundSequence = s.sequence.map((row) =>
      row.map((v) => (v === 2 ? 2 : v === 1 ? 1 : 0) as SoundStep),
    );
    const nextChannels = s.channels.map((c) => ({
      label: c.label,
      machine: { ...c.machine },
      effects: { ...c.effects, colorFx: { ...c.effects.colorFx } },
    }));
    const userView = buildUserPatternView(s);
    lastPushedRef.current = {
      sequence: nextSeq,
      grouping: nextGrouping,
      stepUnit: nextMeter.stepUnit,
    };
    ignoreNextSessionRef.current = true;
    session.loadPattern(userView);
    session.setChannels(nextChannels);
    setBpm(s.bpm);
    setName(s.name);
    setSavedId(s.id);
    setMeter(nextMeter);
    setGrouping(nextGrouping);
    setSequence(nextSeq);
    setCountInBars(s.countInBars);
    setSwing(s.swing);
    setStrongAmp(s.strongAmp);
    setWeakAmp(s.weakAmp);
    setReverbWet(s.reverbWet);
    setReverbSize(s.reverbSize);
    setReverbDecay(s.reverbDecay);
    setDelayWet(s.delayWet);
    setDelayTime(s.delayTime);
    setDelayFeedback(s.delayFeedback);
    setDefaultKitState(s.defaultKit);
    setPatternRegion(s.region);
    setPatternGenre(s.genre);
    setPatternTags(s.tags);
    setPatternStory(s.story);
    setSwingable(s.swingable);
    setToast(`Loaded ${s.name}`);
    // setBpm + many setters close over engine/session; safe to omit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, isPlaying, session]);

  const loadSavedPattern = useCallback(async (p: StudioPatternListItem) => {
    const studio = await loadStudioPattern(p.id);
    if (studio) applyStudioPattern(studio);
  }, [applyStudioPattern]);

  // Cross-tab handoff — when Practice (or any other surface) routes
  // here with an `initialSoundPatternId`, fetch + load that pattern
  // on mount. setState happens inside a microtask (`.then`) so the
  // React-19 set-state-in-effect rule is satisfied.
  useEffect(() => {
    if (!initialSoundPatternId) return;
    let active = true;
    loadStudioPattern(initialSoundPatternId)
      .then((studio) => {
        if (!active) return;
        if (studio) applyStudioPattern(studio);
        onConsumedInitial?.();
      })
      .catch(() => { /* IDB unavailable — silent */ });
    return () => { active = false; };
  }, [initialSoundPatternId, applyStudioPattern, onConsumedInitial]);

  const onDeleteSaved = useCallback(async (id: string) => {
    try {
      await deleteStudioPattern(id);
      if (savedId === id) setSavedId(null);
      onSavedPatternsChanged?.();
      await refreshSavedList();
      setToast('Deleted');
    } catch {
      setToast('Delete failed');
    }
  }, [savedId, onSavedPatternsChanged, refreshSavedList]);

  // ── Kit save/load/delete ─────────────────────────────────────────
  // Kits are channels-only (palette). Loading a kit replaces the
  // active channels but leaves sequence + meter + feel + master FX
  // alone, so users can A/B kits against the same rhythm.
  const onSaveKit = useCallback(async () => {
    const trimmed = kitName.trim() || 'My Ensemble';
    const now = Date.now();
    const id = savedKitId ?? kebabId(trimmed);
    const existing = savedKitId ? savedKitList.find((k) => k.id === savedKitId) : undefined;
    const kit: SoundKit = {
      id,
      name: trimmed,
      channels: channels.map((c) => ({
        label: c.label,
        machine: { ...c.machine },
        effects: { ...c.effects, colorFx: { ...c.effects.colorFx } },
      })),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    try {
      await saveSoundKit(kit);
      setSavedKitId(id);
      setKitName(trimmed);
      setToast(savedKitId ? 'Kit updated' : 'Kit saved');
      await refreshSavedKitList();
    } catch {
      setToast('Save failed');
    }
  }, [kitName, savedKitId, savedKitList, channels, refreshSavedKitList]);

  const loadSavedKit = useCallback((k: SoundKit) => {
    setKitName(k.name);
    setSavedKitId(k.id);
    setChannels(k.channels.map((c) => ({
      label: c.label,
      machine: { ...c.machine },
      effects: { ...c.effects, colorFx: { ...c.effects.colorFx } },
    })));
    setToast(`Kit: ${k.name}`);
  }, [setChannels]);

  const onDeleteSavedKit = useCallback(async (id: string) => {
    try {
      await deleteSoundKit(id);
      if (savedKitId === id) setSavedKitId(null);
      await refreshSavedKitList();
      setToast('Kit deleted');
    } catch {
      setToast('Delete failed');
    }
  }, [savedKitId, refreshSavedKitList]);

  // Start a fresh 4-channel (Kick, Snare, Hat, Open Hat), 4/4 (4 quarters),
  // TR-808 starter pattern in Studio (and sync straight into session).
  const onNewBlank = useCallback(() => {
    if (isPlaying) {
      engine.stop();
      setIsPlaying(false);
      setCurrentStep(-1);
    }
    const freshName = nextPatternName(savedList.map((p) => p.name));
    const fresh = createFresh808Pattern(freshName);
    const nextMeter: MeterPreset = {
      label: fresh.timeSig,
      grouping: [...fresh.grouping],
      stepUnit: fresh.stepUnit,
    };
    const nextSeq: SoundSequence = [
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ];
    lastPushedRef.current = {
      sequence: nextSeq,
      grouping: [...fresh.grouping],
      stepUnit: fresh.stepUnit,
    };
    setName(freshName);
    setSavedId(null);
    setMeter(nextMeter);
    setGrouping([...fresh.grouping]);
    setSequence(nextSeq);
    const md = defaultMetadata();
    setDefaultKitState('808');
    setPatternRegion(md.region);
    setPatternGenre(md.genre);
    setPatternTags(['custom', '808']);
    setPatternStory('');
    setSwingable(true);
    session.loadPattern(fresh);
    setToast('New 4/4 · 808 pattern');
    window.setTimeout(() => setToast(null), 1800);
  }, [engine, isPlaying, savedList, session]);

  // ASDFG → channels 1-5 at amp 1.0; QWERT → same channels at amp 2.0
  // (accent). Numeric 1-5 also accepted.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (e.repeat) return;
      const key = e.key.toLowerCase();
      const padIdx: Record<string, [number, number]> = {
        a: [0, 1], s: [1, 1], d: [2, 1], f: [3, 1], g: [4, 1],
        q: [0, 2], w: [1, 2], e: [2, 2], r: [3, 2], t: [4, 2],
        '1': [0, 1], '2': [1, 1], '3': [2, 1], '4': [3, 1], '5': [4, 1],
      };
      const action = padIdx[key];
      if (action) {
        e.preventDefault();
        void trigger(action[0], action[1]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [trigger]);

  // Space toggles play/stop. (T-for-tap can't go here — the audition
  // keyboard already maps T to channel-5 accent.) Skipped when typing
  // in an input; tap-tempo lives on its transport button instead.
  useEffect(() => {
    const onSpace = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      const el = e.target as HTMLElement | null;
      if (
        el
        && (
          el.tagName === 'INPUT'
          || el.tagName === 'TEXTAREA'
          || el.tagName === 'SELECT'
          || el.tagName === 'BUTTON'
          || el.tagName === 'A'
          || el.isContentEditable
        )
      ) return;
      e.preventDefault();
      void onPlayToggle();
    };
    window.addEventListener('keydown', onSpace);
    return () => window.removeEventListener('keydown', onSpace);
  }, [onPlayToggle]);

  // Every per-knob handler now does two things:
  //   1. setChannels — keeps React state in sync for UI display
  //   2. emit ParamEvent — drives the engine through the bus + router
  //                        + adapters, the same path MIDI / automation
  //                        will use later
  //
  // The bulk applyChannelEffects + setMachines effect above still runs
  // on channels[] change — it's idempotent and acts as a safety net
  // for paths that bypass the bus (initial state, pattern load).
  const setKnob = useCallback((channelIdx: number, knobId: string, value: number) => {
    setChannels((cs) => cs.map((c, i) => (
      i === channelIdx ? { ...c, machine: { ...c.machine, [knobId]: value } } : c
    )));
    engine.getEventBus().emit({
      type: 'param', target: `channel.${channelIdx}.machine.${knobId}`, value,
    });
  }, [engine, setChannels]);

  const setDiscrete = useCallback((channelIdx: number, fieldId: string, value: string) => {
    setChannels((cs) => cs.map((c, i) => (
      i === channelIdx ? { ...c, machine: { ...c.machine, [fieldId]: value } } : c
    )));
    engine.getEventBus().emit({
      type: 'param', target: `channel.${channelIdx}.machine.${fieldId}`, value,
    });
  }, [engine, setChannels]);

  const setMixer = useCallback(
    (channelIdx: number, field: 'level' | 'pan' | 'reverbSend' | 'delaySend', value: number) => {
      setChannels((cs) => cs.map((c, i) => (
        i === channelIdx
          ? { ...c, effects: { ...c.effects, [field]: value } }
          : c
      )));
      engine.getEventBus().emit({
        type: 'param', target: `channel.${channelIdx}.${field}`, value,
      });
    },
    [engine, setChannels],
  );

  const swapArchetype = useCallback((channelIdx: number, id: VoiceArchetypeId) => {
    setChannels((cs) => cs.map((c, i) => (
      i === channelIdx ? { ...c, machine: { ...VOICE_MACHINES[id].defaults } } : c
    )));
    engine.getEventBus().emit({
      type: 'param', target: `channel.${channelIdx}.machine.archetype`, value: id,
    });
  }, [engine, setChannels]);

  const setChannelLabel = useCallback((channelIdx: number, label: string) => {
    setChannels((cs) => cs.map((c, i) => (i === channelIdx ? { ...c, label } : c)));
  }, [setChannels]);

  // Channel count is variable (1..MAX_CHANNELS). See module-level
  // constant for the cap rationale (Pattern.tracks voice-keyed shape).
  const addChannel = useCallback(() => {
    const nextIdx = channels.length;
    if (nextIdx >= MAX_CHANNELS) return;
    const voice = ALL_VOICES[nextIdx];
    const labels: Record<string, string> = { KK: 'Kick', SN: 'Snare', HH: 'Hat', OH: 'Open hat', CP: 'Clap' };
    setChannels((cs) => [
      ...cs,
      {
        label: labels[voice] ?? `Ch ${nextIdx + 1}`,
        machine: buildKitMachine(session.kit, voice),
        effects: defaultChannelEffects(),
      },
    ]);
    setSequence((seq) => [...seq, Array<SoundStep>(stepsPerBar).fill(0)]);
  }, [channels.length, session.kit, setChannels, stepsPerBar]);

  const removeChannel = useCallback((idx: number) => {
    if (channels.length <= 1) return;
    setChannels((cs) => cs.filter((_, i) => i !== idx));
    setSequence((seq) => seq.filter((_, i) => i !== idx));
  }, [channels.length, setChannels]);

  // Per-channel polyrhythm: cycle that row's length through a fixed
  // ladder. n === stepsPerBar means "main rate" (no polyrhythm).
  // Sequence row resizes (truncate or pad with zeros). Engine
  // re-anchors that channel at the next bar boundary.
  const setSubdivisions = useCallback((channelIdx: number, n: number) => {
    const target = Math.max(2, Math.floor(n));
    setSequence((seq) => seq.map((row, i) => {
      if (i !== channelIdx) return row;
      if (row.length === target) return row;
      if (row.length > target) return row.slice(0, target);
      return [...row, ...Array<SoundStep>(target - row.length).fill(0)];
    }));
  }, []);

  // Color-FX type swap — rebuilds the colorFx object with this type's
  // defaults so the user always lands on a sensible starting point.
  const setColorFxType = useCallback((channelIdx: number, type: ColorFx['type']) => {
    setChannels((cs) => cs.map((c, i) => (
      i === channelIdx
        ? { ...c, effects: { ...c.effects, colorFx: defaultColorFx(type) } }
        : c
    )));
    engine.getEventBus().emit({
      type: 'param', target: `channel.${channelIdx}.color.type`, value: type,
    });
  }, [engine, setChannels]);

  // Update one parameter of the current colorFx. The cast is safe at
  // runtime because the caller knows the active type — we only ever
  // call this from JSX that's already gated on type. Keeping the
  // signature broad (string + value) avoids verbose generic noise here.
  const setColorFxParam = useCallback(
    (channelIdx: number, field: string, value: number | string) => {
      setChannels((cs) => cs.map((c, i) => {
        if (i !== channelIdx) return c;
        const next = { ...c.effects.colorFx, [field]: value } as ColorFx;
        return { ...c, effects: { ...c.effects, colorFx: next } };
      }));
      engine.getEventBus().emit({
        type: 'param', target: `channel.${channelIdx}.color.${field}`, value,
      });
    },
    [engine, setChannels],
  );

  const applyPreset = useCallback((channelIdx: number, presetId: string) => {
    setChannels((cs) => cs.map((c, i) => {
      if (i !== channelIdx) return c;
      const m = VOICE_MACHINES[c.machine.archetype as VoiceArchetypeId];
      const presets = m.presets;
      if (!presets || !presets[presetId]) return c;
      const merged = { ...c.machine, ...presets[presetId] };
      // Emit a ParamEvent for every knob the preset touched so the
      // adapter cache + engine see the new values through the bus.
      const bus = engine.getEventBus();
      for (const [knob, v] of Object.entries(presets[presetId])) {
        if (knob === 'archetype') continue;
        bus.emit({
          type: 'param',
          target: `channel.${channelIdx}.machine.${knob}`,
          value: v as number | string,
        });
      }
      return { ...c, machine: merged };
    }));
  }, [engine, setChannels]);

  return (
    <main className="bf-sound-page">
      {showSpectrum && <SpectrumAnalyzer engine={engine} />}

      <header className="bf-sound-hero bf-studio-compact-hero">
        <div className="bf-studio-bar" role="toolbar" aria-label="Studio transport">
          <div className="bf-studio-bar-left">
            <h1 className="bf-sound-title">Studio</h1>
            {onOpenPractice && (
              <button
                type="button"
                className="bf-handoff-btn"
                onClick={onOpenPractice}
                title="Practice this pattern with current sounds (keeps playing)"
              >
                ← Practice
              </button>
            )}
            <button
              type="button"
              className={`bf-transport-play bf-transport-play-hero ${isPlaying ? 'on' : ''}`}
              onClick={() => void onPlayToggle()}
              aria-label={isPlaying ? 'Stop' : 'Play'}
              title={isPlaying ? 'Stop (Space)' : 'Play (Space)'}
            >
              {isPlaying ? '■' : '▶'}
            </button>
            <div className="bf-sound-bpm-row">
              <BpmInput bpm={bpm} setBpm={setBpm} className="bf-sound-bpm-input" />
              <button type="button" className="bf-transport-tap" onClick={onTap} title="Tap tempo">tap</button>
            </div>
            {currentBar > 0 && (
              <span className="bf-transport-bar-counter" aria-label="Current bar">bar {currentBar}</span>
            )}
            <div className="bf-sound-volume" title="Master volume — post-everything output level">
              <span className="bf-sound-volume-ico" aria-hidden="true">
                {masterVolume === 0 ? '🔇' : masterVolume < 0.35 ? '🔈' : masterVolume < 0.7 ? '🔉' : '🔊'}
              </span>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(masterVolume * 100)}
                onChange={(e) => setMasterVolume(Number(e.target.value) / 100)}
                aria-label="Master volume"
              />
            </div>
          </div>

          <div className="bf-studio-bar-right">
            {(() => {
              const kind = patternSourceKind(session.pattern);
              return (
                <span
                  className={`bf-source-flag ${kind}`}
                  title={
                    kind === 'library'
                      ? `Curated Library rhythm (${session.pattern.origin})`
                      : kind === 'saved'
                        ? 'Your saved pattern'
                        : 'Unsaved custom pattern'
                  }
                >
                  {kind === 'library' ? 'Library' : kind === 'saved' ? 'My Pattern' : 'New'}
                </span>
              );
            })()}
            <input
              className="bf-sound-name bf-studio-quick-name"
              type="text"
              value={name}
              onChange={(e) => {
                const nextName = e.target.value;
                setName(nextName);
                ignoreNextSessionRef.current = true;
                session.setPattern((prev) => ({ ...prev, name: nextName }));
              }}
              placeholder="Pattern name"
              aria-label="Pattern name"
            />
            {session.dirty && (
              <button
                type="button"
                className="bf-sound-saveBtn"
                onClick={() => session.loadPattern(session.origin)}
                title={
                  isBuiltInPattern(session.origin)
                    ? `Restore original Library rhythm "${session.origin.name}"`
                    : `Revert to "${session.origin.name}"`
                }
              >
                ↺
              </button>
            )}
            <button
              type="button"
              className="bf-sound-saveBtn"
              onClick={onNewBlank}
              title="Start a fresh 4-channel 4/4 pattern with 808 sounds"
            >
              + new
            </button>
            <button
              type="button"
              className="bf-sound-saveBtn bf-sound-saveBtn-primary"
              onClick={() => void onSave()}
              title={savedId ? 'Update saved pattern (beat + sounds)' : 'Save the beat plus the current sounds'}
            >
              {savedId ? 'update' : 'save'}
            </button>
            <button
              type="button"
              className="bf-sound-saveBtn"
              disabled={exportingWav}
              onClick={() => {
                setExportingWav(true);
                void exportStudioWavLoop({
                  name: name.trim() || 'beatforge-loop',
                  sequence,
                  channels,
                  bpm,
                  stepUnit: meter.stepUnit,
                  stepsPerBar,
                  swing: session.swing / 100,
                  grooveOffsets: session.pattern.grooveOffsets,
                  strongAmp: session.strong / 100,
                  weakAmp: session.weak / 100,
                  mutedChannels: session.mutedChannels,
                  soloChannel: session.soloChannel,
                  reverbWet: session.masterMix.reverbWet,
                  reverbSize: session.masterMix.reverbSize,
                  reverbDecay: session.masterMix.reverbDecay,
                  delayWet: session.masterMix.delayWet,
                  delayTime: session.masterMix.delayTime,
                  delayFeedback: session.masterMix.delayFeedback,
                  bars: 2,
                })
                  .then(() => {
                    setToast('exported 2-bar WAV');
                    window.setTimeout(() => setToast(null), 2000);
                  })
                  .catch(() => {
                    setToast('WAV export failed');
                    window.setTimeout(() => setToast(null), 2000);
                  })
                  .finally(() => setExportingWav(false));
              }}
              title="Render a seamless 2-bar 16-bit stereo WAV loop offline for your DAW or sampler"
            >
              {exportingWav ? 'rendering…' : '↓ WAV'}
            </button>
            {toast && <span className="bf-sound-toast">{toast}</span>}

            <div className="bf-studio-tray-tabs" role="tablist" aria-label="Studio drawers">
              <button
                type="button"
                role="tab"
                aria-selected={studioTray === 'presets'}
                className={`bf-studio-tray-tab ${studioTray === 'presets' ? 'on' : ''}`}
                onClick={() => toggleTray('presets')}
              >
                Presets
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={studioTray === 'mix'}
                className={`bf-studio-tray-tab ${studioTray === 'mix' ? 'on' : ''}`}
                onClick={() => toggleTray('mix')}
              >
                Mix &amp; FX
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={studioTray === 'info'}
                className={`bf-studio-tray-tab ${studioTray === 'info' ? 'on' : ''}`}
                onClick={() => toggleTray('info')}
              >
                Info
              </button>
            </div>
          </div>
        </div>

        {studioTray === 'presets' && (
          <div className="bf-studio-tray">
            <div className="bf-sound-patternbar bf-sound-kitbar bf-sound-kitbar-secondary">
              <span className="bf-sound-bar-tag" title="Saves only the 5 channel voices — reusable across patterns.">
                ensemble <span className="bf-sound-bar-hint">(sounds only)</span>
              </span>
              <select
                className="bf-sound-kit-preset"
                value=""
                onChange={(e) => {
                  const kit = e.target.value as KitId;
                  if (!kit) return;
                  session.setKit(kit);
                  setKitName(`${KIT_LABELS[kit]} kit`);
                  setSavedKitId(null);
                  e.target.value = '';
                }}
                title="Load a default ensemble as a starting point"
                aria-label="Load default ensemble"
              >
                <option value="">load kit…</option>
                {KIT_GROUPS.map((g) => (
                  <optgroup key={g.label} label={g.label}>
                    {g.kits.map((k) => (
                      <option key={k} value={k}>{KIT_LABELS[k]}</option>
                    ))}
                  </optgroup>
                ))}
              </select>
              <input
                className="bf-sound-name"
                type="text"
                value={kitName}
                onChange={(e) => setKitName(e.target.value)}
                placeholder="Ensemble name"
                aria-label="Ensemble name"
              />
              <button
                type="button"
                className="bf-sound-saveBtn bf-sound-saveBtn-secondary"
                onClick={() => void onSaveKit()}
                title={savedKitId ? 'Update saved sounds — beat is unaffected' : 'Save the 5 channel voices for reuse across patterns'}
              >
                {savedKitId ? 'update sounds' : 'save sounds'}
              </button>
              <div className="bf-sound-savedlist" role="list">
                {savedKitList.length === 0 && (
                  <span className="bf-sound-savedempty">no saved ensembles yet</span>
                )}
                {savedKitList.map((k) => (
                  <span
                    key={k.id}
                    role="listitem"
                    className={`bf-sound-savedchip ${k.id === savedKitId ? 'on' : ''}`}
                  >
                    <button
                      type="button"
                      className="bf-sound-savedchip-load"
                      onClick={() => loadSavedKit(k)}
                      title={`Load ensemble — ${k.channels.map((c) => c.label).join(', ')}`}
                    >
                      {k.name}
                    </button>
                    <button
                      type="button"
                      className="bf-sound-savedchip-del"
                      onClick={() => void onDeleteSavedKit(k.id)}
                      title="Delete"
                      aria-label={`Delete ensemble ${k.name}`}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            </div>

            <div className="bf-sound-patternbar bf-sound-patternbar-primary">
              <span className="bf-sound-bar-tag" title="Saves the beat AND the current sounds. Use this to save your work.">
                patterns <span className="bf-sound-bar-hint">(beat + sounds)</span>
              </span>
              <button
                type="button"
                className="bf-sound-newBtn"
                onClick={onNewBlank}
                title="New blank pattern"
              >
                + new blank
              </button>
              <div className="bf-sound-savedlist" role="list">
                {savedList.length === 0 && (
                  <span className="bf-sound-savedempty">no saved patterns yet</span>
                )}
                {savedList.map((p) => (
                  <span
                    key={p.id}
                    role="listitem"
                    className={`bf-sound-savedchip ${p.id === savedId ? 'on' : ''}`}
                  >
                    <button
                      type="button"
                      className="bf-sound-savedchip-load"
                      onClick={() => loadSavedPattern(p)}
                      title={`Load — ${p.bpm} BPM, ${p.grouping.join('+')}`}
                    >
                      {p.name}
                    </button>
                    <button
                      type="button"
                      className="bf-sound-savedchip-del"
                      onClick={() => void onDeleteSaved(p.id)}
                      title="Delete"
                      aria-label={`Delete ${p.name}`}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            </div>
          </div>
        )}

        {studioTray === 'mix' && (
          <div className="bf-studio-tray">
            <div className="bf-sound-feelbar">
              <div className="bf-feel-control">
                <span className="bf-feel-label">count-in</span>
                <div className="bf-feel-pills">
                  {[0, 1, 2, 4].map((n) => (
                    <button
                      key={n}
                      type="button"
                      className={`bf-feel-pill ${countInBars === n ? 'on' : ''}`}
                      onClick={() => setCountInBars(n)}
                    >
                      {n === 0 ? 'off' : `${n}b`}
                    </button>
                  ))}
                </div>
              </div>
              <div className={`bf-feel-control ${(meter.stepUnit === 2 || meter.stepUnit === 4) ? 'disabled' : ''}`}>
                <span className="bf-feel-label">swing {Math.round(swing * 100)}%</span>
                <input
                  type="range" min={0.5} max={0.67} step={0.01}
                  value={swing}
                  disabled={(meter.stepUnit === 2 || meter.stepUnit === 4)}
                  onChange={(e) => setSwing(Number(e.target.value))}
                  aria-label="Swing"
                />
              </div>
              <span className="bf-feel-divider" />
              <div className="bf-feel-control">
                <span className="bf-feel-label">strong {Math.round(strongAmp * 100)}%</span>
                <input
                  type="range" min={0} max={1.5} step={0.05}
                  value={strongAmp}
                  onChange={(e) => setStrongAmp(Number(e.target.value))}
                  aria-label="Strong accent amp"
                />
              </div>
              <div className="bf-feel-control">
                <span className="bf-feel-label">weak {Math.round(weakAmp * 100)}%</span>
                <input
                  type="range" min={0} max={1.5} step={0.05}
                  value={weakAmp}
                  onChange={(e) => setWeakAmp(Number(e.target.value))}
                  aria-label="Weak accent amp"
                />
              </div>
              <span className="bf-feel-divider" />
              <div className="bf-feel-control">
                <span className="bf-feel-label">dry {Math.round(dryLevel * 100)}%</span>
                <input
                  type="range" min={0} max={1} step={0.01}
                  value={dryLevel}
                  onChange={(e) => setDryLevel(Number(e.target.value))}
                  aria-label="Dry-bus level"
                />
              </div>
              <div className="bf-feel-control">
                <span className="bf-feel-label">rev {Math.round(reverbWet * 100)}%</span>
                <input
                  type="range" min={0} max={1} step={0.01}
                  value={reverbWet}
                  onChange={(e) => setReverbWet(Number(e.target.value))}
                  aria-label="Master reverb wet"
                />
              </div>
              <div className="bf-feel-control">
                <span className="bf-feel-label">dly {Math.round(delayWet * 100)}%</span>
                <input
                  type="range" min={0} max={1} step={0.01}
                  value={delayWet}
                  onChange={(e) => setDelayWet(Number(e.target.value))}
                  aria-label="Master delay wet"
                />
              </div>
            </div>
            <MasterFxDetails
              reverbSize={reverbSize}
              reverbDecay={reverbDecay}
              delayTime={delayTime}
              delayFeedback={delayFeedback}
              onReverbSize={setReverbSize}
              onReverbDecay={setReverbDecay}
              onDelayTime={setDelayTime}
              onDelayFeedback={setDelayFeedback}
            />
          </div>
        )}

        {studioTray === 'info' && (
          <div className="bf-studio-tray">
            <div className="bf-studio-info-head">
              <p className="bf-sound-sub">{t('studio.intro')}</p>
              <button
                type="button"
                className={`bf-spectrum-toggle ${showSpectrum ? 'on' : ''}`}
                onClick={() => setShowSpectrum((v) => !v)}
                title="Show / hide the spectrum readout"
                aria-pressed={showSpectrum}
              >
                {showSpectrum ? 'hide spectrum' : 'show spectrum'}
              </button>
            </div>
            <div className="bf-sound-feelbar bf-sound-meta-feelbar">
              <label className="bf-feel-control">
                <span className="bf-feel-label">region</span>
                <select
                  className="bf-sound-meta-input"
                  value={patternRegion}
                  onChange={(e) => setPatternRegion(e.target.value as RegionId)}
                >
                  {REGION_OPTIONS.map((r) => (
                    <option key={r} value={r}>{r}</option>
                  ))}
                </select>
              </label>
              <label className="bf-feel-control">
                <span className="bf-feel-label">genre</span>
                <select
                  className="bf-sound-meta-input"
                  value={patternGenre}
                  onChange={(e) => setPatternGenre(e.target.value as Genre)}
                >
                  {GENRE_OPTIONS.map((g) => (
                    <option key={g} value={g}>{g}</option>
                  ))}
                </select>
              </label>
              <label className="bf-feel-control">
                <span className="bf-feel-label">default kit</span>
                <select
                  className="bf-sound-meta-input"
                  value={defaultKit}
                  onChange={(e) => setDefaultKitState(e.target.value as KitId)}
                >
                  {ALL_KITS.map((k) => (
                    <option key={k} value={k}>{KIT_LABELS[k]}</option>
                  ))}
                </select>
              </label>
              <label className="bf-feel-control bf-sound-meta-toggle">
                <input
                  type="checkbox"
                  checked={swingable}
                  onChange={(e) => setSwingable(e.target.checked)}
                />
                <span className="bf-feel-label">swingable</span>
              </label>
              <label className="bf-feel-control bf-feel-grow">
                <span className="bf-feel-label">tags</span>
                <input
                  className="bf-sound-meta-input"
                  type="text"
                  value={patternTags.join(', ')}
                  onChange={(e) => setPatternTags(
                    e.target.value.split(',').map((t) => t.trim()).filter(Boolean),
                  )}
                  placeholder="house, four-on-floor"
                />
              </label>
              <label className="bf-feel-control bf-feel-fullrow">
                <span className="bf-feel-label">story</span>
                <textarea
                  className="bf-sound-meta-input"
                  rows={2}
                  value={patternStory}
                  onChange={(e) => setPatternStory(e.target.value)}
                  placeholder="Where this rhythm comes from, what to listen for…"
                />
              </label>
            </div>
          </div>
        )}
      </header>

      <section className="bf-sound-sequencer">
        <PatternStage
          timeSig={meter.label}
          stepsPerBar={stepsPerBar}
          stepUnit={meter.stepUnit}
          grouping={grouping}
          rows={channels.map((c, i) => ({
            label: c.label,
            short: shortFor(c.label),
            steps: sequence[i] ?? [],
            cursor: rowCursors[i] ?? -1,
          }))}
          headCursor={currentStep}
          view={viewMode}
          onViewChange={setViewMode}
          onSelectMeter={(next) => onMeterChange({
            label: next.timeSig,
            grouping: next.grouping,
            stepUnit: next.stepUnit,
          }, next.rescale)}
          onGroupingChange={onGroupingChange}
          onToggleCell={onToggleCell}
          mutedChannels={session.mutedChannels}
          soloChannel={session.soloChannel}
          onToggleMute={session.toggleMute}
          onToggleSolo={session.toggleSolo}
          onClearMuteSolo={session.clearMuteSolo}
          extraGroupingControls={
            <GroupingTextEditor
              key={grouping.join(',')}
              initialText={grouping.join(',')}
              stepsPerBar={stepsPerBar}
              onApply={onGroupingTextApply}
            />
          }
          footerActions={
            <button
              type="button"
              className="bf-sound-clear-btn"
              onClick={onClear}
              title="Clear all steps"
            >
              clear
            </button>
          }
        />
      </section>

      <section className="bf-sound-grid">
        {channels.map((c, i) => (
          <ChannelStripCard
            key={i}
            index={i}
            channel={c}
            canRemove={channels.length > 1}
            row={sequence[i] ?? []}
            rowCursor={rowCursors[i] ?? -1}
            stepsPerBar={stepsPerBar}
            grouping={grouping}
            onLabelChange={setChannelLabel}
            onRemove={removeChannel}
            onTrigger={trigger}
            onSubdivisionsChange={setSubdivisions}
            onSwapArchetype={swapArchetype}
            onApplyPreset={applyPreset}
            onSetKnob={setKnob}
            onSetDiscrete={setDiscrete}
            onSetColorFxType={setColorFxType}
            onSetColorFxParam={setColorFxParam}
            onSetMixer={setMixer}
          />
        ))}
        {channels.length < MAX_CHANNELS && (
          <button
            type="button"
            className="bf-sound-strip-add"
            onClick={addChannel}
            title="Add a channel"
            aria-label="Add a channel"
          >
            <span className="bf-sound-strip-add-glyph">+</span>
            <span>add channel</span>
          </button>
        )}

      </section>
    </main>
  );
}
