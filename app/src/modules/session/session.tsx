// Session provider + hook. Holds canonical state for Pattern / Kit /
// BPM / Swing / Transport at the App root. Every mode consumes
// useSession() and reads the same state — switching tabs preserves
// what's playing, what's tuned, what's edited.
//
// Pattern is the mutable spine. setPattern((prev) => …) lets any
// mode patch it; the engine receives the new pattern via
// engine.loadPattern AND every other consuming mode sees the new
// reference on next render.
//
// loadPattern(p) is the explicit reset: snaps bpm/kit to the pattern's
// defaults, drops edits. Used by Library's "open here" handoffs.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ALL_VOICES, trackMeta, type KitId, type Pattern } from '../../patterns/types';
import { detachFromLibrary } from '../../patterns/freshPattern';
import type { Channel } from '../../patterns/types-sound';
import { defaultChannelEffects } from '../../patterns/types-sound';
import type { SoundEngine } from '../../audio/runtime/sound-engine';
import { buildKitMachine, KIT_COLOR_FX, KIT_REVERB_SEND, KIT_VOICE_LABELS } from '../../audio/runtime/kit-presets';
import { parseTimeSigDenom, stepToNaturalBpm } from '../../audio/tempo';
import { DEFAULT_MASTER_MIX, type MasterMix, type Session } from './types';
import { SessionContext } from './context';

interface SessionProviderProps {
  engine: SoundEngine;
  initialPattern: Pattern;
  /** Optional override for the initial kit. Default: pattern.defaultKit. */
  initialKit?: KitId;
  children: React.ReactNode;
}

/** Compute the natural BPM for a pattern's default tempo — Practice's
 *  user-facing convention. */
function naturalBpmForPattern(p: Pattern): number {
  const denom = parseTimeSigDenom(p.timeSig);
  return stepToNaturalBpm(p.bpm.default, p.stepUnit, denom);
}

/** Friendly labels per VoiceId — what shows up as the channel name
 *  in Sound's mixer + the row label in BeatDots / StepGrid. Matches
 *  the pre-session local default Sound used to ship. */
const VOICE_LABELS: Record<typeof ALL_VOICES[number], string> = {
  KK: 'Kick',
  SN: 'Snare',
  HH: 'Hat',
  OH: 'Open hat',
  CP: 'Clap',
};

/** Default channels for a kit — one Channel per ALL_VOICES position,
 *  machine = kit preset, effects = defaults, label = friendly voice
 *  name. Used on initial mount, on loadPattern, and on setKit to
 *  re-seed timbre across channels. */
function channelsForKit(kit: KitId): Channel[] {
  const reverbSend = KIT_REVERB_SEND[kit] ?? 0.15;
  const colorFx = KIT_COLOR_FX[kit] ?? { type: 'none' as const };
  const labels = KIT_VOICE_LABELS[kit];
  return ALL_VOICES.map((voiceId, i) => ({
    label: labels?.[voiceId] ?? VOICE_LABELS[voiceId] ?? voiceId,
    machine: buildKitMachine(kit, voiceId),
    effects: {
      ...defaultChannelEffects(),
      reverbSend: i === 0 ? Math.min(0.03, reverbSend) : reverbSend,
      colorFx: { ...colorFx },
    },
  }));
}

/** Count voices the pattern actually uses (last non-empty voice's
 *  position + 1). Lets Studio auto-fit to a Practice pattern's real
 *  voice count instead of always showing the full 5 strips —
 *  cross-tab handoff produces fewer channels for sparser patterns. */
function usedVoiceCount(p: Pattern): number {
  let lastUsed = 0;
  for (let i = 0; i < ALL_VOICES.length; i++) {
    const t = p.tracks[ALL_VOICES[i]];
    if (!t) continue;
    const meta = trackMeta(t, p.steps);
    if (meta.pattern && meta.pattern.some((v) => v !== 0)) lastUsed = i + 1;
  }
  if (lastUsed === 0) {
    // Blank starter pattern: preserve declared tracks (e.g. 4 channels: KK, SN, HH, OH).
    for (let i = 0; i < ALL_VOICES.length; i++) {
      if (p.tracks[ALL_VOICES[i]]) lastUsed = i + 1;
    }
  }
  return Math.max(1, lastUsed);
}

export function SessionProvider({ engine, initialPattern, initialKit, children }: SessionProviderProps) {
  const [pattern, setPatternState] = useState<Pattern>(initialPattern);
  const [origin, setOriginState] = useState<Pattern>(initialPattern);
  const [kit, setKitState] = useState<KitId>(initialKit ?? initialPattern.defaultKit);
  const [channels, setChannelsState] = useState<Channel[]>(
    () => channelsForKit(initialKit ?? initialPattern.defaultKit)
      .slice(0, usedVoiceCount(initialPattern)),
  );
  const [bpm, setBpmState] = useState<number>(() => naturalBpmForPattern(initialPattern));
  const [swing, setSwingState] = useState<number>(50);
  const [strong, setStrongState] = useState<number>(100);
  const [weak, setWeakState] = useState<number>(55);
  const [masterMix, setMasterMixState] = useState<MasterMix>(DEFAULT_MASTER_MIX);
  const [mutedChannels, setMutedChannels] = useState<ReadonlySet<number>>(() => new Set());
  const [soloChannel, setSoloChannel] = useState<number | null>(null);
  const [playing, setPlaying] = useState<boolean>(false);
  const dirty = pattern !== origin;

  // Refs mirror latest pattern/channels/mute so mutators can compute next
  // state + push side effects to the engine OUTSIDE React state updaters.
  const patternRef = useRef(pattern);
  useEffect(() => { patternRef.current = pattern; }, [pattern]);
  const channelsRef = useRef(channels);
  useEffect(() => { channelsRef.current = channels; }, [channels]);
  const mutedRef = useRef(mutedChannels);
  useEffect(() => { mutedRef.current = mutedChannels; }, [mutedChannels]);
  const soloRef = useRef(soloChannel);
  useEffect(() => { soloRef.current = soloChannel; }, [soloChannel]);

  // Initial engine seed: ensure the engine's kit, channels, pattern,
  // and natural BPM match the session from mount.
  const seededEngineRef = useRef(false);
  useEffect(() => {
    if (seededEngineRef.current) return;
    seededEngineRef.current = true;
    engine.setKit(kit);
    engine.setMachines(channels.map((c) => c.machine));
    channels.forEach((c, i) => engine.applyChannelEffects?.(i, c.effects));
    engine.loadPattern(pattern, { preserveChannels: true });
    engine.setNaturalBpm(bpm, parseTimeSigDenom(pattern.timeSig));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one-shot initial seed at provider mount.
  }, [engine]);

  // Push pattern + kit + bpm + swing into the engine on each change.
  // The engine internally compares + re-anchors; cheap when nothing
  // changed (see SoundEngine.loadPattern + setKit + setNaturalBpm).
  // Using a ref to track "was the pattern changed by setPattern (sticky
  // edit) or loadPattern (full reset)?" — sticky edits push pattern
  // but DON'T touch bpm/kit; full reset overwrites all three.

  const loadPattern = useCallback((next: Pattern) => {
    patternRef.current = next;
    setPatternState(next);
    setOriginState(next);
    const nextKit = next.defaultKit;
    setKitState(nextKit);
    // Trim channels to the pattern's actual voice usage so Studio
    // doesn't render 2 empty strips for a 3-voice Practice pattern.
    const fullChannels = channelsForKit(nextKit);
    const nextChannels = fullChannels.slice(0, usedVoiceCount(next));
    channelsRef.current = nextChannels;
    setChannelsState(nextChannels);
    const nextBpm = naturalBpmForPattern(next);
    setBpmState(nextBpm);
    const emptyMute = new Set<number>();
    mutedRef.current = emptyMute;
    soloRef.current = null;
    setMutedChannels(emptyMute);
    setSoloChannel(null);
    engine.setMuteMask?.(emptyMute, null);
    // Engine sync: apply kit + trimmed channels first, then load the
    // pattern with preserveChannels so the engine keeps the exact
    // session channels + effects without overwriting them.
    engine.setKit(nextKit);
    engine.setMachines(nextChannels.map((c) => c.machine));
    nextChannels.forEach((c, i) => engine.applyChannelEffects?.(i, c.effects));
    engine.loadPattern(next, { preserveChannels: true });
    const denom = parseTimeSigDenom(next.timeSig);
    engine.setNaturalBpm(nextBpm, denom);
  }, [engine]);

  const setKit = useCallback((k: KitId) => {
    setKitState(k);
    const nextChannels = channelsForKit(k);
    channelsRef.current = nextChannels;
    setChannelsState(nextChannels);
    engine.setKit(k);
    engine.setMachines(nextChannels.map((c) => c.machine));
    nextChannels.forEach((c, i) => engine.applyChannelEffects?.(i, c.effects));
  }, [engine]);

  const setChannels = useCallback((next: Channel[]) => {
    channelsRef.current = next;
    setChannelsState(next);
    // Push every channel's machine + effects to the engine so the
    // audio graph matches the React state. setMachines also calls
    // ensureStripCount internally so a length change works.
    engine.setMachines(next.map((c) => c.machine));
    next.forEach((c, i) => engine.applyChannelEffects?.(i, c.effects));
  }, [engine]);

  const setChannel = useCallback((idx: number, updater: (prev: Channel) => Channel) => {
    const prev = channelsRef.current;
    const cur = prev[idx];
    if (!cur) return;
    const updated = updater(cur);
    const next = prev.slice();
    next[idx] = updated;
    channelsRef.current = next;
    setChannelsState(next);
    // Push per-channel changes outside the state updater so React 19
    // StrictMode doesn't double-apply side effects.
    engine.applyChannelMachine?.(idx, updated.machine);
    engine.applyChannelEffects?.(idx, updated.effects);
  }, [engine]);

  const commitSavedPattern = useCallback((saved: Pattern) => {
    patternRef.current = saved;
    setPatternState(saved);
    setOriginState(saved);
  }, []);

  const setPattern = useCallback((updater: (prev: Pattern) => Pattern) => {
    const prev = patternRef.current;
    const rawNext = updater(prev);
    if (rawNext === prev) return;
    // Editing a built-in Library rhythm immediately detaches it into a
    // fresh custom "New Pattern" so cultural origin/region/story never
    // stick around on the user's modified beat. `origin` stays intact so
    // Revert can still restore the pristine Library pattern.
    const next = prev.builtIn ? detachFromLibrary(prev, rawNext) : rawNext;
    patternRef.current = next;
    setPatternState(next);
    // Preserve custom channel machines & effects on sticky pattern edits!
    engine.loadPattern(next, { preserveChannels: true });
  }, [engine]);

  const setBpm = useCallback((b: number) => {
    setBpmState(b);
    const denom = parseTimeSigDenom(patternRef.current.timeSig);
    engine.setNaturalBpm(b, denom);
  }, [engine]);

  const setSwing = useCallback((s: number) => {
    setSwingState(s);
    // Map slider 0..100 to engine swing 0.5..0.84 (matches useMetronome's
    // mapping so the curve feels identical regardless of which surface
    // changed it).
    const v = 0.5 + ((s - 50) / 100) * 0.34;
    engine.setSwing(v);
  }, [engine]);

  const setStrong = useCallback((s: number) => {
    setStrongState(s);
  }, []);

  const setWeak = useCallback((w: number) => {
    setWeakState(w);
  }, []);

  const setMasterMix = useCallback((patch: Partial<MasterMix>) => {
    setMasterMixState((prev) => ({ ...prev, ...patch }));
  }, []);

  const toggleMute = useCallback((idx: number) => {
    const next = new Set(mutedRef.current);
    if (next.has(idx)) next.delete(idx);
    else next.add(idx);
    mutedRef.current = next;
    setMutedChannels(next);
    engine.setMuteMask?.(next, soloRef.current);
  }, [engine]);

  const toggleSolo = useCallback((idx: number) => {
    const next = soloRef.current === idx ? null : idx;
    soloRef.current = next;
    setSoloChannel(next);
    engine.setMuteMask?.(mutedRef.current, next);
  }, [engine]);

  const clearMuteSolo = useCallback(() => {
    const empty = new Set<number>();
    mutedRef.current = empty;
    soloRef.current = null;
    setMutedChannels(empty);
    setSoloChannel(null);
    engine.setMuteMask?.(empty, null);
  }, [engine]);

  const start = useCallback((opts: { countInBars?: number } = {}) => {
    setPlaying(true);
    void engine.play(opts);
  }, [engine]);

  const stop = useCallback(() => {
    setPlaying(false);
    engine.stop();
  }, [engine]);

  const session: Session = useMemo(() => ({
    pattern, origin, dirty, kit, channels, bpm, swing, strong, weak, masterMix,
    mutedChannels, soloChannel, playing,
    loadPattern, commitSavedPattern, setKit, setChannels, setChannel,
    setPattern, setBpm, setSwing, setStrong, setWeak, setMasterMix,
    toggleMute, toggleSolo, clearMuteSolo,
    start, stop,
  }), [
    pattern, origin, dirty, kit, channels, bpm, swing, strong, weak, masterMix,
    mutedChannels, soloChannel, playing,
    loadPattern, commitSavedPattern, setKit, setChannels, setChannel,
    setPattern, setBpm, setSwing, setStrong, setWeak, setMasterMix,
    toggleMute, toggleSolo, clearMuteSolo, start, stop,
  ]);

  return (
    <SessionContext.Provider value={session}>
      {children}
    </SessionContext.Provider>
  );
}

