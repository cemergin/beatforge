import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SoundEngine } from '../../audio/runtime/sound-engine';
import { parseTimeSigDenom, stepToNaturalBpm } from '../../audio/tempo';
import { useMetronome } from '../../audio/useMetronome';
import { useSession } from '../../modules/session';
import type { KitId, Pattern, Velocity, VoiceId } from '../../patterns/types';
import { ALL_VOICES, isBuiltInPattern, isSavedUserPattern, patternSourceKind, trackMeta } from '../../patterns/types';
import { createFresh808Pattern, rescaleSteps } from '../../patterns/freshPattern';
import type { MeterSelection } from '../../components/MeterBar';
import { KIT_VOICE_LABELS } from '../../audio/runtime/kit-presets';
import { PATTERNS, patternById } from '../../patterns/seed';
import {
  clearKitOverride,
  getHighlights,
  getKitOverride,
  getRecent,
  isHighlighted,
  pushRecent,
  readStorage,
  setKitOverride,
  toggleHighlight,
  writeStorage,
} from '../../lib/storage';
import { BeatDots } from '../../components/BeatDots';
import { Disclosure } from '../../components/Disclosure';
import { PatternStage, type GridView, type PatternStageRow } from '../../components/PatternStage';
import { BpmHero } from '../../components/metronome/BpmHero';
import { PlayVolume } from '../../components/metronome/PlayVolume';
import { CountInPanel } from '../../components/metronome/CountInPanel';
import { AccentsPanel } from '../../components/metronome/AccentsPanel';
import { SwingPanel } from '../../components/metronome/SwingPanel';
import { KitPanel } from '../../components/metronome/KitPanel';
import { Trainer } from './Trainer';
import { useT } from '../../i18n';
import { listSoundPatterns, listSoundKits } from '../../lib/db';
import {
  loadStudioPattern,
  saveStudioPattern,
  buildUserPatternView,
  defaultMetadata,
} from '../../modules/pattern-store';
import { kebabId, sequenceFromPattern, shortFor } from '../Sound/studioHelpers';
import { downloadUserBackup, importUserBackupFile } from '../../lib/backup';
import {
  formatDuration,
  practiceStreakDays,
  readPracticeLog,
  recordPracticeTick,
  todayPracticeSeconds,
  topPracticedPatterns,
  type PracticeLog,
} from '../../lib/practiceLog';
import type { SoundPattern, SoundKit } from '../../patterns/types-sound';
import type { SoundStep } from '../../audio/runtime/sound-engine';

function swingDefaultToSlider(s: number | undefined): number {
  if (s === undefined) return 50;
  return Math.round(50 + ((s - 0.5) / 0.34) * 100);
}

type FocusMode = 'groove' | 'click';

/** Reduce a full pattern to its meter-skeleton: a single kick track that
 *  hits every group downbeat. Bar one strong (velocity 2), every other
 *  group downbeat weak (velocity 1). Keeps stepUnit / steps / grouping /
 *  bpm intact so the visualizers and trainer keep working unchanged.
 *
 *  Why: practitioners often want to play their own instrument over a
 *  bare click — the groove voices become a distraction. This is the
 *  "click only" mode. The reverse ("groove only", no click) just
 *  feeds the original pattern. */
function buildClickSkeleton(pattern: Pattern): Pattern {
  const skeleton: Velocity[] = Array.from({ length: pattern.steps }, () => 0);
  let cursor = 0;
  pattern.grouping.forEach((g, i) => {
    if (cursor < pattern.steps) skeleton[cursor] = (i === 0 ? 2 : 1) as Velocity;
    cursor += g;
  });
  return { ...pattern, tracks: { KK: skeleton } };
}

interface Props {
  engine: SoundEngine;
  onPatternChange: (id: string) => void;
  /** Notify App to refresh the user-pattern cache after a local save/import. */
  onSavedPatternsChanged?: () => void;
  /** Hop to Studio with current pattern + sounds still live. */
  onOpenStudio?: () => void;
  /** Jump to Library to explore & pull in new rhythms. */
  onOpenLibrary?: () => void;
  /** Reserved — Practice's saved-pattern click used to route to the
   *  Sound page; now we load in place via session.loadPattern.
   *  Prop kept on the API so App.tsx still compiles, but unused here. */
  onOpenSoundPattern?: (id: string) => void;
}

export function Practice({ engine, onPatternChange, onSavedPatternsChanged, onOpenStudio, onOpenLibrary }: Props) {
  const t = useT();
  const setPatternId = onPatternChange;
  const session = useSession();
  // The live pattern lives in the session, with cell edits applied.
  // session.setPattern propagates to Studio + Sound; Library load
  // resets via session.loadPattern (called from App.tsx's bridge).
  const pattern: Pattern = session.pattern;
  const origin: Pattern = session.origin;
  const sourceKind = patternSourceKind(pattern);
  const hasEdits = session.dirty;

  const [playing, setPlaying] = useState(() => engine.running);
  const [cursors, setCursors] = useState<Record<string, number>>({});
  const denom = parseTimeSigDenom(pattern.timeSig);

  // Trainer auto-complete needs to call toggle() (declared further
  // down in this component). Refs bridge the declaration order — the
  // arrow we hand to useMetronome is stable; the actual handler reads
  // through the refs which Practice keeps in sync via useEffect below.
  const playingRef = useRef(playing);
  const toggleRef = useRef<() => void | Promise<void>>(() => {});
  const trainerAtTargetRef = useRef<'hold' | 'stop'>('hold');

  const m = useMetronome(engine, {
    stepUnit: pattern.stepUnit,
    timeSig: pattern.timeSig,
    swingable: pattern.swingable ?? false,
    initialBpm: stepToNaturalBpm(pattern.bpm.default, pattern.stepUnit, denom),
    initialSwing: swingDefaultToSlider(pattern.swingDefault),
    playing,
    onTrainerComplete: () => {
      // Hold at target BPM by default so the musician keeps playing in the
      // groove; stop transport only when the user chose "At target: Stop".
      if (trainerAtTargetRef.current === 'stop' && playingRef.current) {
        void toggleRef.current();
      }
    },
  });
  const {
    bpm, setBpm, handleTap, tapTimes, resetTaps,
    trainerOn, setTrainerOn, trainerCfg, setTrainerCfg, trainerBar, setTrainerBar, trainerCycleStartMs,
    countInBars, setCountInBars, countingIn, setCountingIn,
    strong, setStrong, weak, setWeak,
    swing, setSwing,
    masterVolume, setMasterVolume,
  } = m;

  // Kit override is hydrated from localStorage per-pattern (spec §9 v1.3).
  const [kitOverride, setKitOverrideState] = useState<KitId | null>(
    () => getKitOverride(pattern.id),
  );
  const activeKit: KitId = kitOverride ?? pattern.defaultKit;

  const [view, setView] = useState<GridView>(
    () => (readStorage('bf_view') as GridView) || 'circular',
  );
  const [grouping, setGrouping] = useState<number[]>(pattern.grouping);
  const [focus, setFocus] = useState<FocusMode>(
    () => ((readStorage('bf_focus') as FocusMode) || 'groove'),
  );
  useEffect(() => { writeStorage('bf_focus', focus); }, [focus]);

  const [highlights, setHighlights] = useState<string[]>(() => getHighlights());
  const [recent, setRecent] = useState<string[]>(() => getRecent());
  const [shareToast, setShareToast] = useState<string | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [rightTab, setRightTab] = useState<'kit' | 'trainer' | 'feel'>('kit');
  const [stageFocus, setStageFocus] = useState(false);
  const [gapOn, setGapOn] = useState(false);
  const [gapPlay, setGapPlay] = useState(3);
  const [gapMute, setGapMute] = useState(1);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const [practiceSeconds, setPracticeSeconds] = useState(0);
  const [practiceLog, setPracticeLog] = useState<PracticeLog>(() => readPracticeLog());
  const bpmRef = useRef(bpm);
  useEffect(() => { bpmRef.current = bpm; }, [bpm]);

  // Sync Gap-Click bar gate to the engine; clear on unmount so Library/Studio
  // never inherit silent bars.
  useEffect(() => {
    engine.setBarGate(gapOn ? gapPlay : 0, gapOn ? gapMute : 0);
  }, [engine, gapOn, gapPlay, gapMute]);
  useEffect(() => () => engine.setBarGate(0, 0), [engine]);

  // Keep count-in click grouping synced whenever user changes grouping pills.
  useEffect(() => {
    engine.setGrouping(grouping);
  }, [engine, grouping]);

  // Elapsed practice timer — ticks once per second while playing, and
  // persists to the quiet local practice log every 5 seconds.
  useEffect(() => {
    if (!playing) return;
    let accum = 0;
    const id = window.setInterval(() => {
      setPracticeSeconds((s) => s + 1);
      accum++;
      if (accum >= 5) {
        setPracticeLog(recordPracticeTick(pattern.id, pattern.name, bpmRef.current, accum));
        accum = 0;
      }
    }, 1000);
    return () => {
      window.clearInterval(id);
      if (accum > 0) {
        setPracticeLog(recordPracticeTick(pattern.id, pattern.name, bpmRef.current, accum));
      }
    };
  }, [playing, pattern.id, pattern.name]);

  const defaultNaturalBpm = useMemo(
    () => stepToNaturalBpm(origin.bpm.default, origin.stepUnit, parseTimeSigDenom(origin.timeSig)),
    [origin],
  );

  // Which saved ensemble (SoundKit) is currently applied — used to
  // mark the corresponding row as selected. Cleared on pattern
  // change and on kit override (since either action diverges from
  // the saved ensemble's exact channel state).
  const [activeEnsembleId, setActiveEnsembleId] = useState<string | null>(null);

  // User's saved soundPatterns + soundKits from the new Sound system.
  // Loaded once on mount via promise-then so the React-19
  // set-state-in-effect lint stays happy.
  const [savedSoundPatterns, setSavedSoundPatterns] = useState<SoundPattern[]>([]);
  const [savedSoundKits, setSavedSoundKits] = useState<SoundKit[]>([]);
  useEffect(() => {
    let active = true;
    listSoundPatterns()
      .then((list) => { if (active) setSavedSoundPatterns(list); })
      .catch(() => { /* IDB unavailable */ });
    listSoundKits()
      .then((list) => { if (active) setSavedSoundKits(list); })
      .catch(() => { /* IDB unavailable */ });
    return () => { active = false; };
  }, []);

  // rAF cursor polling — only runs while transport is active so idle
  // Practice tabs don't spin at 60fps.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const loop = () => {
      setCursors(engine.audibleCursors());
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [engine, playing]);

  // Stored count-in timer so stop/pattern-change/unmount can cancel it.
  // Declared before the pattern-change reset effect that calls it.
  const countInTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearCountInTimer = useCallback(() => {
    if (countInTimerRef.current !== null) {
      clearTimeout(countInTimerRef.current);
      countInTimerRef.current = null;
    }
  }, []);
  useEffect(() => clearCountInTimer, [clearCountInTimer]);

  // Sync local Practice UI state whenever session.origin changes via
  // session.loadPattern (Library handoff, Starred/Recent click, Revert,
  // + New). Skips initial mount (so Studio → Practice preserves edits)
  // and skips in-place saves (`commitSavedPattern`) via skipNextOriginResetRef.
  const originMountedRef = useRef(false);
  const skipNextOriginResetRef = useRef(false);
  useEffect(() => {
    if (!originMountedRef.current) {
      originMountedRef.current = true;
      return;
    }
    if (skipNextOriginResetRef.current) {
      skipNextOriginResetRef.current = false;
      return;
    }
    engine.stop();
    setPlaying(false);
    setCountingIn(false);
    clearCountInTimer();
    setBpm(stepToNaturalBpm(origin.bpm.default, origin.stepUnit, parseTimeSigDenom(origin.timeSig)));
    setSwing(swingDefaultToSlider(origin.swingDefault));
    setGrouping(origin.grouping.slice());
    setKitOverrideState(getKitOverride(origin.id));
    setActiveEnsembleId(null);
    resetTaps();
    if (isBuiltInPattern(origin) || isSavedUserPattern(origin)) {
      writeStorage('bf_pattern', origin.id);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- sync recent strip on deliberate pattern load.
      setRecent(pushRecent(origin.id));
    }
    setTrainerBar(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [origin]);

  // session is read through a ref by the effects below so they can
  // reach session.channels / session.setKit without listing `session`
  // in their dep arrays — adding session would loop because session
  // mutates whenever any of its state pieces change, which would re-
  // fire the effect, which would call session.* again, etc.
  const sessionRef = useRef(session);
  useEffect(() => { sessionRef.current = session; }, [session]);

  // Track the previous focus so we can detect a groove ↔ click toggle
  // and restart the grid in unison. Cell edits (pattern alone changes)
  // shouldn't reset phase; focus toggles should.
  const prevFocusRef = useRef<FocusMode>(focus);
  useEffect(() => {
    const focusChanged = prevFocusRef.current !== focus;
    prevFocusRef.current = focus;
    const base = focus === 'click' ? buildClickSkeleton(pattern) : pattern;
    engine.loadPattern({ ...base, grouping }, { preserveChannels: true });
    // Force every channel back to step 0 of the next bar so they
    // start together after the swap (otherwise rows whose length
    // didn't change keep playing at their current phase).
    if (focusChanged) engine.restartFromNextBar();
  }, [engine, pattern, grouping, focus]);

  // Kit application — same initial-mount guard as the patternId reset
  // above. On mount the session already has the right channels (carried
  // from Studio or from the previous Practice session). Only fire on
  // EXPLICIT kit changes (user picked a different kit). Routing through
  // session.setKit instead of engine.setKit keeps session.channels +
  // engine in lockstep so a Practice→Studio handoff sees the same state.
  const kitMountedRef = useRef(false);
  useEffect(() => {
    if (!kitMountedRef.current) {
      kitMountedRef.current = true;
      return;
    }
    sessionRef.current.setKit(activeKit);
  }, [activeKit]);
  useEffect(() => { writeStorage('bf_view', view); }, [view]);

  const toggle = useCallback(async () => {
    try {
      await engine.ensureCtx();
    } catch (err) {
      // iOS Safari / autoplay-blocked — surface in console for now, keep
      // Play button responsive.
      console.warn('[BeatForge] Audio context failed to start', err);
      return;
    }
    if (playing) {
      engine.stop();
      setPlaying(false);
      setCountingIn(false);
      clearCountInTimer();
    } else {
      if (bpm < trainerCfg.from && trainerOn) setBpm(trainerCfg.from);
      // BPM is already pushed to the engine by useMetronome's
      // engine.setNaturalBpm effect — no need to re-push it here
      // with the legacy step-BPM conversion (which would clobber
      // the correct quarter-BPM the session computed).
      engine.start(countInBars);
      setPlaying(true);
      clearCountInTimer();
      if (countInBars > 0) {
        setCountingIn(true);
        // barSec at the engine's now-quarter-BPM convention. natural
        // bpm × stepUnit / denom gives main-step bpm; pattern.steps /
        // mainStepBpm × 60 gives the bar duration in seconds —
        // identical to the legacy AudioEngine formula.
        const stepBpm = (bpm * pattern.stepUnit) / denom;
        const barSec = pattern.steps * (60 / stepBpm);
        countInTimerRef.current = setTimeout(() => {
          setCountingIn(false);
          countInTimerRef.current = null;
        }, countInBars * barSec * 1000);
      }
    }
  }, [engine, playing, bpm, trainerOn, trainerCfg.from, countInBars, pattern.steps, pattern.stepUnit, denom, clearCountInTimer, setBpm, setCountingIn]);

  // Keep the trainer-complete bridge refs current. The arrow we passed
  // to useMetronome captures these refs once and reads through them at
  // call time, side-stepping the declaration-order constraint.
  useEffect(() => { playingRef.current = playing; }, [playing]);
  useEffect(() => { toggleRef.current = toggle; }, [toggle]);
  useEffect(() => { trainerAtTargetRef.current = trainerCfg.atTarget ?? 'hold'; }, [trainerCfg.atTarget]);

  // Keyboard shortcuts — Space for play/stop, 1-9 for highlights,
  // T for tap-tempo, S for toggle star.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (
        target.tagName === 'INPUT'
        || target.tagName === 'TEXTAREA'
        || target.tagName === 'SELECT'
        || target.isContentEditable
      )) return;
      if (e.code === 'Space') {
        // Don't hijack Space when focused on a button or link so keyboard
        // users can still activate focused controls normally.
        if (target && (target.tagName === 'BUTTON' || target.tagName === 'A')) return;
        e.preventDefault();
        toggle();
        return;
      }
      if (e.key.toLowerCase() === 't' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.repeat) {
        e.preventDefault();
        handleTap();
        return;
      }
      // Trainer recovery: [ steps BPM down, ] steps BPM up — both by
      // the trainer's current step. Lets a stuck player drop back a
      // notch without disabling the trainer or hunting for the slider.
      if (e.key === '[' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setBpm((b) => Math.max(30, b - trainerCfg.step));
        setTrainerBar(0);
        return;
      }
      if (e.key === ']' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setBpm((b) => Math.min(400, b + trainerCfg.step));
        setTrainerBar(0);
        return;
      }
      if (e.key === 'ArrowUp' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        const delta = e.shiftKey ? 10 : 1;
        setBpm((b) => Math.min(400, b + delta));
        return;
      }
      if (e.key === 'ArrowDown' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        const delta = e.shiftKey ? 10 : 1;
        setBpm((b) => Math.max(30, b - delta));
        return;
      }
      if (e.key >= '1' && e.key <= '9' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const idx = Number(e.key) - 1;
        const hl = getHighlights();
        if (hl[idx]) { setPatternId(hl[idx]); }
      }
      if (e.key.toLowerCase() === 's' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (isBuiltInPattern(pattern) || isSavedUserPattern(pattern)) {
          setHighlights(toggleHighlight(pattern.id));
        }
      }
      if (e.key === '?' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
      }
      if (e.key.toLowerCase() === 'f' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setStageFocus((v) => !v);
      }
      if (e.key === 'Escape') {
        if (shortcutsOpen) setShortcutsOpen(false);
        else if (stageFocus) setStageFocus(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggle, pattern, handleTap, setPatternId, setBpm, setTrainerBar, trainerCfg.step, shortcutsOpen, stageFocus]);

  const curStep = useMemo(() => {
    if (!playing) return -1;
    const firstTrack = Object.keys(pattern.tracks)[0];
    if (!firstTrack) return -1;
    const td = pattern.tracks[firstTrack as VoiceId]!;
    const meta = trackMeta(td, pattern.steps);
    if (meta.subdivisions !== pattern.steps) return -1;
    return cursors[firstTrack] ?? -1;
  }, [cursors, pattern, playing]);

  // Toggle a single cell — pushes the new pattern through the session
  // so Studio sees the same edits. Never mutates the seed pattern object.
  const toggleStep = useCallback((tr: VoiceId, s: number) => {
    session.setPattern((prev) => {
      const current = prev.tracks[tr];
      if (!current) return prev;
      const srcArr: Velocity[] = Array.isArray(current) ? current : current.pattern;
      const nextArr: Velocity[] = srcArr.slice();
      nextArr[s] = (nextArr[s] === 0 ? 2 : nextArr[s] === 2 ? 1 : 0) as Velocity;
      const newTrack = Array.isArray(current) ? nextArr : { ...current, pattern: nextArr };
      return { ...prev, tracks: { ...prev.tracks, [tr]: newTrack } };
    });
  }, [session]);

  // Build unified PatternStage rows so Practice and Studio display the
  // exact same channel names, cells, mute/solo indices, and playhead cursors.
  const trackList = Object.keys(pattern.tracks) as VoiceId[];
  const stageRows: PatternStageRow[] = trackList.map((tr) => {
    const td = pattern.tracks[tr]!;
    const meta = trackMeta(td, pattern.steps);
    const chIdx = ALL_VOICES.indexOf(tr);
    const label = (chIdx >= 0 ? session.channels[chIdx]?.label : undefined)
      || KIT_VOICE_LABELS[activeKit]?.[tr]
      || String(tr);
    return {
      label,
      short: shortFor(label),
      steps: meta.pattern.slice() as SoundStep[],
      cursor: playing ? (cursors[tr] ?? -1) : -1,
      channelIndex: chIdx >= 0 ? chIdx : undefined,
    };
  });

  // Live meter & grid-definition change in Practice — switches time
  // signature, step count, subdivision, and grouping in place while
  // rescaling hits (×2 / ÷2 preserves exact beat positions).
  const handleSelectMeter = useCallback((next: MeterSelection) => {
    setGrouping(next.grouping);
    session.setPattern((prev) => {
      const nextTracks: Pattern['tracks'] = {};
      for (const [voice, td] of Object.entries(prev.tracks) as Array<[VoiceId, Pattern['tracks'][VoiceId]]>) {
        if (!td) continue;
        const meta = trackMeta(td, prev.steps);
        nextTracks[voice] = rescaleSteps(meta.pattern, next.steps, next.rescale);
      }
      return {
        ...prev,
        timeSig: next.timeSig,
        steps: next.steps,
        stepUnit: next.stepUnit,
        grouping: next.grouping.slice(),
        mnemonics: next.steps === prev.steps ? prev.mnemonics : undefined,
        tracks: nextTracks,
      };
    });
  }, [session]);

  // Start a fresh 4-channel (Kick, Snare, Hat, Open Hat), 4/4 (4 quarters),
  // TR-808 starter pattern right from Practice.
  const handleNewPattern = useCallback(() => {
    if (playing) {
      engine.stop();
      setPlaying(false);
      setCountingIn(false);
      clearCountInTimer();
    }
    const fresh = createFresh808Pattern('New Pattern');
    setKitOverrideState(null);
    setActiveEnsembleId(null);
    setGrouping(fresh.grouping);
    setSwing(50);
    setTrainerBar(0);
    resetTaps();
    session.loadPattern(fresh);
    setShareToast('New 4/4 · 808 pattern');
    window.setTimeout(() => setShareToast(null), 1800);
  }, [playing, engine, clearCountInTimer, setCountingIn, setSwing, setTrainerBar, resetTaps, session]);

  const handleGroupingChange = useCallback((nextGrouping: number[]) => {
    setGrouping(nextGrouping);
    session.setPattern((prev) => ({
      ...prev,
      grouping: nextGrouping.slice(),
    }));
  }, [session]);

  // Save current Practice rhythm (beat + meter + tempo + active sounds)
  // straight into local IndexedDB using the inline editable pattern name.
  const handleSavePractice = useCallback(async () => {
    const trimmed = pattern.name.trim() || `My ${pattern.timeSig} Groove`;
    const now = Date.now();
    const existingSavedId = isSavedUserPattern(pattern) ? pattern.id : null;
    let id = existingSavedId ?? kebabId(trimmed);
    // Never collide with a built-in Library pattern ID.
    if (!existingSavedId && PATTERNS.some((p) => p.id === id)) {
      id = `${id}-${now.toString(36).slice(-4)}`;
    }
    const existingRecord = existingSavedId
      ? savedSoundPatterns.find((sp) => sp.id === existingSavedId)
      : undefined;
    const quarterBpm = Math.round((bpm * 4) / Math.max(1, denom));
    const seq = sequenceFromPattern({ ...pattern, grouping }, session.channels.length);
    const { reverbWet, reverbSize, reverbDecay, delayWet, delayTime, delayFeedback } = session.masterMix;
    const md = defaultMetadata();
    const studio = {
      id,
      name: trimmed,
      bpm: quarterBpm,
      grouping: grouping.slice(),
      stepUnit: pattern.stepUnit,
      sequence: seq,
      channels: session.channels.map((c) => ({
        label: c.label,
        machine: { ...c.machine },
        effects: { ...c.effects, colorFx: { ...c.effects.colorFx } },
      })),
      countInBars,
      swing: 0.5 + ((swing - 50) / 100) * 0.34,
      strongAmp: strong / 100,
      weakAmp: weak / 100,
      reverbWet,
      reverbSize,
      reverbDecay,
      delayWet,
      delayTime,
      delayFeedback,
      createdAt: existingRecord?.createdAt ?? now,
      updatedAt: now,
      ...md,
      region: isSavedUserPattern(pattern) ? pattern.region : md.region,
      genre: isSavedUserPattern(pattern) ? pattern.genre : md.genre,
      tags: isSavedUserPattern(pattern) ? [...pattern.tags] : ['user-saved'],
      story: isSavedUserPattern(pattern) ? (pattern.story ?? '') : '',
      defaultKit: activeKit,
      swingable: pattern.swingable ?? false,
    };
    try {
      await saveStudioPattern(studio);
      const savedView = buildUserPatternView(studio);
      skipNextOriginResetRef.current = true;
      session.commitSavedPattern(savedView);
      onSavedPatternsChanged?.();
      const list = await listSoundPatterns();
      setSavedSoundPatterns(list);
      setShareToast(existingSavedId ? `Updated "${trimmed}"` : `Saved "${trimmed}"`);
      window.setTimeout(() => setShareToast(null), 1800);
    } catch {
      setShareToast('Save failed');
      window.setTimeout(() => setShareToast(null), 1800);
    }
  }, [pattern, grouping, bpm, denom, session, countInBars, swing, strong, weak, activeKit, savedSoundPatterns, onSavedPatternsChanged]);

  const canStar = sourceKind === 'library' || sourceKind === 'saved';
  const starred = canStar && isHighlighted(pattern.id);
  const starToggle = () => {
    if (!canStar) return;
    setHighlights(toggleHighlight(pattern.id));
  };

  // Smart share: short ?pattern=<id> for an unedited seed pattern
  // (compact, stable). Hash URL the moment the user's touched anything
  // (grouping permutation, cell toggle, or a non-seed pattern).
  const shareCurrent = useCallback(async () => {
    try {
      const { buildSmartShareUrl } = await import('../../patterns/serialize');
      const effective = { ...pattern, grouping };
      const seedMatch = PATTERNS.find((p) => p.id === effective.id);
      const untouched = !!seedMatch
        && effective.grouping.join('+') === seedMatch.grouping.join('+')
        && !hasEdits;
      const url = await buildSmartShareUrl(
        effective,
        (id) => untouched && id === seedMatch!.id,
      );
      await navigator.clipboard.writeText(url);
      setShareToast(t('practice.share_copied'));
    } catch {
      setShareToast(t('practice.share_failed'));
    }
    window.setTimeout(() => setShareToast(null), 1800);
  }, [pattern, grouping, hasEdits, t]);

  const meterChanged = pattern.timeSig !== origin.timeSig
    || pattern.steps !== origin.steps
    || pattern.stepUnit !== origin.stepUnit;
  const groupingChanged = grouping.join('+') !== origin.grouping.join('+');
  const isDirty = session.dirty || groupingChanged;
  const displayName = pattern.name || 'New Pattern';
  const detachedFromLibrary = isDirty && isBuiltInPattern(origin) && !isBuiltInPattern(pattern);

  const revertToOrigin = useCallback(() => {
    session.loadPattern(origin);
    setGrouping(origin.grouping.slice());
  }, [session, origin]);

  return (
    <main className={`bf-main ${stageFocus ? 'stage-focus' : ''}`}>
      <aside className="bf-left">
        <div className={`bf-pattern-card ${isDirty ? 'dirty' : ''}`}>
          <div className="bf-pattern-head">
            <div className="bf-pattern-name bf-pattern-name-edit">
              <input
                ref={nameInputRef}
                type="text"
                className="bf-pattern-name-input"
                value={pattern.name}
                onChange={(e) => {
                  const nextName = e.target.value;
                  session.setPattern((prev) => ({ ...prev, name: nextName }));
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.currentTarget.blur();
                    void handleSavePractice();
                  } else if (e.key === 'Escape') {
                    e.currentTarget.blur();
                  }
                }}
                placeholder="Name this pattern…"
                aria-label="Pattern name"
                title="Click to rename pattern (Enter to save)"
              />
              {isDirty && (
                <span
                  className="bf-pattern-dirty-pill"
                  title={t('practice.pattern_dirty_title')}
                  aria-label={t('practice.pattern_dirty')}
                >
                  {sourceKind === 'saved' ? 'edited' : 'unsaved'}
                </span>
              )}
            </div>
            <div className="bf-pattern-head-actions">
              <button
                className="bf-share-btn"
                onClick={() => void handleSavePractice()}
                title={sourceKind === 'saved' ? `Update "${displayName}"` : `Save "${displayName}" to My Rhythms`}
                aria-label="Save rhythm"
                type="button"
              >
                ↓
              </button>
              <button
                className="bf-share-btn"
                onClick={shareCurrent}
                title={t('practice.share_title')}
                aria-label={t('practice.share_pattern')}
                type="button"
              >
                ↗
              </button>
              {canStar && (
                <button
                  className={`bf-star ${starred ? 'on' : ''}`}
                  onClick={starToggle}
                  title={starred ? t('practice.unstar_title') : t('practice.star_title')}
                  aria-label={starred ? t('practice.unstar_label') : t('practice.star_label')}
                >
                  {starred ? '★' : '☆'}
                </button>
              )}
            </div>
          </div>
          <div className="bf-pattern-origin-row">
            <span className={`bf-source-flag ${sourceKind}`}>
              {sourceKind === 'library' ? 'Library' : sourceKind === 'saved' ? 'My Pattern' : 'New Pattern'}
            </span>
            {sourceKind === 'library' && pattern.origin && (
              <span className="bf-pattern-origin">{pattern.origin}</span>
            )}
          </div>
          <div className="bf-pattern-meta">
            <span className="bf-meta-badge">{pattern.timeSig}</span>
            <span className="bf-meta-badge alt">{grouping.join('+')}</span>
            {pattern.poly && <span className="bf-meta-badge alt">poly</span>}
            <button
              type="button"
              className="bf-handoff-inline"
              onClick={handleNewPattern}
              title="Start a fresh 4-channel 4/4 pattern with 808 sounds"
            >
              + New
            </button>
            {onOpenStudio && (
              <button
                type="button"
                className="bf-handoff-inline"
                onClick={onOpenStudio}
                title="Open current pattern & sounds in Studio (keeps playing)"
              >
                Studio →
              </button>
            )}
          </div>
          {isDirty && (
            <div className="bf-dirty-actions">
              <button
                type="button"
                className="bf-dirty-btn revert"
                onClick={revertToOrigin}
                title={`Restore original "${origin.name}" (${origin.timeSig})`}
              >
                {detachedFromLibrary ? `↺ ${origin.name}` : '↺ Revert'}
              </button>
              <button
                type="button"
                className="bf-dirty-btn save"
                onClick={() => void handleSavePractice()}
                title={sourceKind === 'saved' ? `Update "${displayName}"` : `Save "${displayName}" to My Rhythms`}
              >
                {sourceKind === 'saved' ? 'Update pattern' : 'Save pattern'}
              </button>
            </div>
          )}
          {shareToast && <div className="bf-share-toast">{shareToast}</div>}
        </div>

        <BpmHero
          bpm={bpm}
          setBpm={setBpm}
          onTap={handleTap}
          tapArmed={tapTimes.length > 0}
          countingIn={countingIn}
          timeSig={pattern.timeSig}
          baseBpm={defaultNaturalBpm}
        >
          <BeatDots grouping={grouping} currentStep={curStep} size={12} />
        </BpmHero>

        <PlayVolume
          playing={playing}
          onToggle={toggle}
          volume={masterVolume}
          onVolumeChange={setMasterVolume}
        />

        <div
          className="bf-focus-toggle"
          role="radiogroup"
          aria-label={t('practice.focus_label')}
        >
          <button
            type="button"
            role="radio"
            aria-checked={focus === 'groove'}
            className={`bf-focus-pill ${focus === 'groove' ? 'on' : ''}`}
            onClick={() => setFocus('groove')}
            title={t('practice.groove_title')}
          >
            {t('practice.groove_button')}
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={focus === 'click'}
            className={`bf-focus-pill ${focus === 'click' ? 'on' : ''}`}
            onClick={() => setFocus('click')}
            title={t('practice.click_title')}
          >
            {t('practice.click_button')}
          </button>
        </div>

        {highlights.length > 0 && (
          <div className="bf-strip">
            <div className="bf-strip-label">★ starred</div>
            <div className="bf-strip-chips">
              {highlights.map((id) => {
                const p = patternById(id);
                if (!p) return null;
                return (
                  <button
                    key={id}
                    className={`bf-strip-chip ${id === pattern.id ? 'on' : ''}`}
                    onClick={() => setPatternId(id)}
                    title={p.name}
                  >
                    {p.name}
                  </button>
                );
              })}
            </div>
          </div>
        )}
        {recent.length > 1 && (
          <div className="bf-strip">
            <div className="bf-strip-label">recent</div>
            <div className="bf-strip-chips">
              {recent.slice(0, 8).map((id) => {
                const p = patternById(id);
                if (!p) return null;
                return (
                  <button
                    key={id}
                    className={`bf-strip-chip muted ${id === pattern.id ? 'on' : ''}`}
                    onClick={() => setPatternId(id)}
                    title={p.name}
                  >
                    {p.name}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {pattern.story && !meterChanged && (
          <Disclosure
            className="bf-story"
            summary={t('practice.story_disclosure')}
          >
            <p>{pattern.story}</p>
          </Disclosure>
        )}

        <Disclosure
          className="bf-panel bf-pattern-list-panel"
          summaryClassName="bf-panel-head"
          open={savedSoundPatterns.length > 0}
          summary={
            <>
              <span>{t('practice.local_patterns')}</span>
              <span className="bf-pattern-list-count">{savedSoundPatterns.length}</span>
            </>
          }
        >
          {savedSoundPatterns.length > 0 ? (
            <div className="bf-pattern-list">
              {savedSoundPatterns.map((sp) => {
                const isActive = pattern.id === sp.id;
                return (
                  <button
                    key={sp.id}
                    className={`bf-pattern-row ${isActive ? 'on' : ''}`}
                    onClick={async () => {
                      const studio = await loadStudioPattern(sp.id);
                      if (!studio) return;
                      const p = buildUserPatternView(studio);
                      const d = parseTimeSigDenom(p.timeSig);
                      const nextBpm = Math.round(sp.bpm * d / 4);
                      skipNextOriginResetRef.current = true;
                      session.loadPattern(p);
                      session.setChannels(sp.channels);
                      session.setBpm(nextBpm);
                      setBpm(nextBpm);
                      setGrouping(p.grouping.slice());
                      setKitOverrideState(null);
                      setActiveEnsembleId(null);
                    }}
                    title={`Load — ${sp.bpm} BPM, ${sp.grouping.join('+')}`}
                  >
                    <span className="bf-pattern-row-name">{sp.name}</span>
                    <span className="bf-pattern-row-sig">{sp.grouping.reduce((a, b) => a + b, 0)}/{sp.stepUnit}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="bf-pattern-empty">
              Save a rhythm with ↓ above, or import a backup below.
            </div>
          )}
          <div className="bf-backup-bar">
            <button
              type="button"
              className="bf-backup-btn"
              disabled={savedSoundPatterns.length === 0 && savedSoundKits.length === 0}
              onClick={async () => {
                try {
                  const res = await downloadUserBackup();
                  setShareToast(`Exported ${res.patterns} rhythms · ${res.ensembles} ensembles`);
                } catch {
                  setShareToast('Export failed');
                }
                window.setTimeout(() => setShareToast(null), 2200);
              }}
              title="Download all saved rhythms & ensembles as JSON"
            >
              ⤓ Export
            </button>
            <button
              type="button"
              className="bf-backup-btn"
              onClick={() => importInputRef.current?.click()}
              title="Import rhythms & ensembles from a JSON backup"
            >
              ⤒ Import
            </button>
            <input
              ref={importInputRef}
              type="file"
              accept="application/json,.json"
              style={{ display: 'none' }}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                try {
                  const res = await importUserBackupFile(file);
                  const [pats, kits] = await Promise.all([listSoundPatterns(), listSoundKits()]);
                  setSavedSoundPatterns(pats);
                  setSavedSoundKits(kits);
                  onSavedPatternsChanged?.();
                  setShareToast(`Imported ${res.patterns} rhythms · ${res.ensembles} ensembles`);
                } catch {
                  setShareToast('Invalid backup file');
                }
                window.setTimeout(() => setShareToast(null), 2200);
              }}
            />
          </div>
        </Disclosure>

        {onOpenLibrary && (
          <button
            type="button"
            className="bf-library-launcher"
            onClick={onOpenLibrary}
          >
            <span>Explore {PATTERNS.length} rhythms in Library</span>
            <span aria-hidden="true">→</span>
          </button>
        )}
      </aside>

      <section className={`bf-grid-wrap ${countingIn ? 'counting-in' : ''}`}>
        {stageFocus && (
          <div className="bf-focus-bar" role="toolbar" aria-label="Stage transport">
            <button
              type="button"
              className={`bf-focus-play ${playing ? 'on' : ''}`}
              onClick={() => void toggle()}
              title="Play / Stop (Space)"
            >
              {playing ? '■ Stop' : '▶ Play'}
            </button>
            <div className="bf-focus-title">
              <strong>{displayName}</strong>
              <span>{pattern.timeSig} · {grouping.join('+')}</span>
            </div>
            <div className="bf-focus-bpm">
              <button type="button" onClick={() => setBpm((b) => Math.max(30, b - 5))} title="−5 BPM">−5</button>
              <button type="button" onClick={() => setBpm((b) => Math.max(30, b - 1))} title="−1 BPM">−</button>
              <span className="bf-focus-bpm-val">{bpm}</span>
              <button type="button" onClick={() => setBpm((b) => Math.min(400, b + 1))} title="+1 BPM">+</button>
              <button type="button" onClick={() => setBpm((b) => Math.min(400, b + 5))} title="+5 BPM">+5</button>
            </div>
            <button
              type="button"
              className="bf-focus-exit"
              onClick={() => setStageFocus(false)}
              title="Exit focus mode (F or Esc)"
            >
              Exit focus
            </button>
          </div>
        )}
        <PatternStage
          timeSig={pattern.timeSig}
          stepsPerBar={pattern.steps}
          stepUnit={pattern.stepUnit}
          grouping={grouping}
          rows={stageRows}
          headCursor={curStep}
          view={view}
          onViewChange={setView}
          onSelectMeter={handleSelectMeter}
          onGroupingChange={handleGroupingChange}
          onToggleCell={(rowIdx, stepIdx) => {
            const tr = trackList[rowIdx];
            if (tr) toggleStep(tr, stepIdx);
          }}
          mutedChannels={session.mutedChannels}
          soloChannel={session.soloChannel}
          onToggleMute={session.toggleMute}
          onToggleSolo={session.toggleSolo}
          onClearMuteSolo={session.clearMuteSolo}
          mnemonics={pattern.mnemonics}
          poly={pattern.poly}
          footerActions={
            <div className="bf-grid-foot-actions">
              <button
                type="button"
                className={`bf-practice-timer ${playing ? 'live' : ''}`}
                onClick={() => setPracticeSeconds(0)}
                title="Practice session timer — click to reset"
                aria-label="Practice session timer, click to reset"
              >
                {`${String(Math.floor(practiceSeconds / 60)).padStart(2, '0')}:${String(practiceSeconds % 60).padStart(2, '0')}`}
              </button>
              <button
                type="button"
                className={`bf-focus-trigger ${stageFocus ? 'on' : ''}`}
                onClick={() => setStageFocus((v) => !v)}
                title={stageFocus ? 'Exit focus mode (F)' : 'Stage focus mode — full-width visualizer (F)'}
                aria-label="Toggle stage focus mode"
              >
                {stageFocus ? '⤡' : '⤢'}
              </button>
              <button
                type="button"
                className="bf-shortcuts-trigger"
                onClick={() => setShortcutsOpen(true)}
                title="Keyboard shortcuts (?)"
                aria-label="Keyboard shortcuts"
              >
                ?
              </button>
              {isDirty && (
                <button
                  type="button"
                  className="bf-reset-edits"
                  onClick={revertToOrigin}
                  title={`Revert to ${origin.name}`}
                >
                  {t('practice.reset_button')}
                </button>
              )}
            </div>
          }
        />
      </section>

      <aside className="bf-right">
        <div className="bf-inspector-tabs" role="tablist" aria-label="Practice tools">
          <button
            type="button"
            role="tab"
            aria-selected={rightTab === 'kit'}
            className={`bf-inspector-tab ${rightTab === 'kit' ? 'on' : ''}`}
            onClick={() => setRightTab('kit')}
          >
            <span>{t('kit.title')}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={rightTab === 'trainer'}
            className={`bf-inspector-tab ${rightTab === 'trainer' ? 'on' : ''}`}
            onClick={() => setRightTab('trainer')}
          >
            <span>{t('trainer.title')}</span>
            {trainerOn && <span className="bf-inspector-pip" aria-label="Active" />}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={rightTab === 'feel'}
            className={`bf-inspector-tab ${rightTab === 'feel' ? 'on' : ''}`}
            onClick={() => setRightTab('feel')}
          >
            <span>Feel</span>
            {(countInBars > 0 || gapOn || (pattern.swingable && swing !== 50)) && (
              <span className="bf-inspector-pip" aria-label="Modified" />
            )}
          </button>
        </div>

        {rightTab === 'kit' && (
          <KitPanel
            activeKit={activeKit}
            onSelect={(k) => {
              setActiveEnsembleId(null);
              if (k === pattern.defaultKit) {
                clearKitOverride(pattern.id);
                setKitOverrideState(null);
              } else {
                setKitOverride(pattern.id, k);
                setKitOverrideState(k);
              }
            }}
            resetTo={kitOverride ? pattern.defaultKit : null}
            onReset={() => {
              setActiveEnsembleId(null);
              clearKitOverride(pattern.id);
              setKitOverrideState(null);
            }}
            savedEnsembles={savedSoundKits}
            activeSavedId={activeEnsembleId}
            onSelectSaved={(kit) => {
              session.setChannels(kit.channels);
              setActiveEnsembleId(kit.id);
            }}
          />
        )}

        {rightTab === 'trainer' && (
          <>
            <Trainer
              cfg={trainerCfg}
              setCfg={setTrainerCfg}
              on={trainerOn}
              setOn={(next) => {
                setTrainerOn(next);
                if (next) {
                  setBpm(trainerCfg.from);
                  setTrainerBar(0);
                  if (!playing) void toggle();
                }
              }}
              bar={trainerBar}
              bpm={bpm}
              defaultBpm={defaultNaturalBpm}
              cycleStartMs={trainerCycleStartMs}
            />
            <div className="bf-panel bf-log-panel">
              <div className="bf-panel-head">
                <span>Session log</span>
                <span className="bf-log-today">{formatDuration(todayPracticeSeconds(practiceLog))} today</span>
              </div>
              <div className="bf-log-stats">
                <div className="bf-log-stat">
                  <span className="bf-log-k">Streak</span>
                  <span className="bf-log-v">{practiceStreakDays(practiceLog)}d</span>
                </div>
                <div className="bf-log-stat">
                  <span className="bf-log-k">Best here</span>
                  <span className="bf-log-v">
                    {practiceLog.patterns[pattern.id]?.bestBpm
                      ? `${practiceLog.patterns[pattern.id].bestBpm} BPM`
                      : '—'}
                  </span>
                </div>
              </div>
              {(() => {
                const top = topPracticedPatterns(practiceLog, 4);
                if (top.length === 0) {
                  return <p className="bf-log-empty">Hit Play to begin logging practice time locally.</p>;
                }
                return (
                  <div className="bf-log-list">
                    {top.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className="bf-log-row"
                        onClick={() => setPatternId(item.id)}
                        title={`Load ${item.name} · best ${item.bestBpm} BPM`}
                      >
                        <span className="bf-log-name">{item.name}</span>
                        <span className="bf-log-meta">
                          {item.bestBpm} BPM · {formatDuration(item.seconds)}
                        </span>
                      </button>
                    ))}
                  </div>
                );
              })()}
            </div>
          </>
        )}

        {rightTab === 'feel' && (
          <>
            <CountInPanel countInBars={countInBars} setCountInBars={setCountInBars} />
            <div className="bf-panel bf-gap-panel">
              <div className="bf-panel-head">
                <span>Gap click</span>
                <button
                  type="button"
                  className={`bf-toggle ${gapOn ? 'on' : ''}`}
                  onClick={() => setGapOn((v) => !v)}
                >
                  {gapOn ? 'On' : 'Off'}
                </button>
              </div>
              <p className="bf-gap-hint">
                Mute bars periodically to test your internal clock.
              </p>
              <div className="bf-gap-controls">
                <span className="bf-gap-label">Play</span>
                <div className="bf-mode-seg">
                  {[1, 2, 3, 4].map((n) => (
                    <button
                      key={n}
                      type="button"
                      className={gapPlay === n ? 'on' : ''}
                      onClick={() => { setGapPlay(n); setGapOn(true); }}
                    >
                      {n}
                    </button>
                  ))}
                </div>
                <span className="bf-gap-label">Mute</span>
                <div className="bf-mode-seg">
                  {[1, 2].map((n) => (
                    <button
                      key={n}
                      type="button"
                      className={gapMute === n ? 'on' : ''}
                      onClick={() => { setGapMute(n); setGapOn(true); }}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            {pattern.swingable && <SwingPanel swing={swing} setSwing={setSwing} />}
            <AccentsPanel
              strong={strong}
              setStrong={setStrong}
              weak={weak}
              setWeak={setWeak}
            />
          </>
        )}
      </aside>

      {shortcutsOpen && (
        <div
          className="bf-confirm-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="bf-shortcuts-title"
          onClick={(e) => { if (e.target === e.currentTarget) setShortcutsOpen(false); }}
        >
          <div className="bf-confirm-card bf-shortcuts-card">
            <div className="bf-shortcuts-head">
              <h2 id="bf-shortcuts-title" className="bf-confirm-title">Keyboard shortcuts</h2>
              <button
                type="button"
                className="bf-modal-close"
                onClick={() => setShortcutsOpen(false)}
                aria-label="Close"
              >
                ✕
              </button>
            </div>
            <dl className="bf-shortcuts-list">
              <div><dt><kbd>Space</kbd></dt><dd>Play / Stop</dd></div>
              <div><dt><kbd>T</kbd></dt><dd>Tap tempo</dd></div>
              <div><dt><kbd>↑</kbd> / <kbd>↓</kbd></dt><dd>±1 BPM</dd></div>
              <div><dt><kbd>Shift</kbd> + <kbd>↑</kbd> / <kbd>↓</kbd></dt><dd>±10 BPM</dd></div>
              <div><dt><kbd>[</kbd> / <kbd>]</kbd></dt><dd>Step BPM by trainer increment</dd></div>
              <div><dt><kbd>1</kbd>–<kbd>9</kbd></dt><dd>Load starred rhythm</dd></div>
              <div><dt><kbd>S</kbd></dt><dd>Star / unstar current rhythm</dd></div>
              <div><dt><kbd>F</kbd></dt><dd>Toggle full-width stage focus</dd></div>
              <div><dt><kbd>?</kbd></dt><dd>Toggle this shortcuts guide</dd></div>
            </dl>
          </div>
        </div>
      )}
    </main>
  );
}
