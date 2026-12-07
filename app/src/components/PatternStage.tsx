import { useMemo, type ReactNode } from 'react';
import type { SoundStep } from '../audio/runtime/sound-engine';
import type { StepUnit } from '../patterns/types';
import { useT } from '../i18n';
import { MeterBar, type MeterSelection } from './MeterBar';
import { StepGrid, type StepGridRow } from './StepGrid';
import { CircularGrid } from './CircularGrid';
import { PillGrid } from './PillGrid';

export type GridView = 'circular' | 'linear' | 'pill';

export interface PatternStageRow {
  label: string;
  short: string;
  steps: SoundStep[];
  cursor: number;
  /** Optional engine channel index when rows are a sparse subset of
   *  ALL_VOICES (e.g. Practice pattern with KK + HH skipping SN).
   *  Defaults to the row's array index. */
  channelIndex?: number;
}

interface PatternStageProps {
  timeSig: string;
  stepsPerBar: number;
  stepUnit: StepUnit;
  grouping: number[];
  rows: PatternStageRow[];
  headCursor: number;
  view: GridView;
  onViewChange: (v: GridView) => void;
  onSelectMeter: (next: MeterSelection) => void;
  onGroupingChange: (g: number[]) => void;
  onToggleCell: (rowIdx: number, stepIdx: number) => void;
  poly?: boolean;
  /** Per-row mute/solo controls (non-destructive, works across all 3 views). */
  mutedChannels?: ReadonlySet<number>;
  soloChannel?: number | null;
  onToggleMute?: (rowIdx: number) => void;
  onToggleSolo?: (rowIdx: number) => void;
  onClearMuteSolo?: () => void;
  /** Optional per-step vocal mnemonics (bols, düm-tek, shōga, compás). */
  mnemonics?: string[];
  /** Optional extra controls next to grouping pills (e.g. Studio's free-form grouping input). */
  extraGroupingControls?: ReactNode;
  /** Optional actions in the footer (e.g. Reset edits in Practice, Clear in Studio). */
  footerActions?: ReactNode;
}

/** Unique cyclic rotations of a grouping array (e.g. [2,2,3] → [2,2,3], [2,3,2], [3,2,2]). */
function groupingRotations(g: readonly number[]): number[][] {
  const seen = new Set<string>();
  const out: number[][] = [];
  for (let i = 0; i < g.length; i++) {
    const rot = [...g.slice(i), ...g.slice(0, i)];
    const key = rot.join('+');
    if (!seen.has(key)) {
      seen.add(key);
      out.push(rot);
    }
  }
  return out;
}

/** Unified beat-organization stage shared by Practice and Studio.
 *  Identical meter bar, view switcher (circular / linear / pill),
 *  grouping permutations, and step grid — only the surrounding toolset
 *  (Practice tools vs. Studio sound-design tools) changes across modes. */
export function PatternStage({
  timeSig,
  stepsPerBar,
  stepUnit,
  grouping,
  rows,
  headCursor,
  view,
  onViewChange,
  onSelectMeter,
  onGroupingChange,
  onToggleCell,
  poly,
  mutedChannels,
  soloChannel = null,
  onToggleMute,
  onToggleSolo,
  onClearMuteSolo,
  mnemonics,
  extraGroupingControls,
  footerActions,
}: PatternStageProps) {
  const t = useT();
  const groupingOptions = useMemo(() => groupingRotations(grouping), [grouping]);
  const isPoly = poly || rows.some((r) => r.steps.length !== stepsPerBar);
  const hasMuteOrSolo = soloChannel !== null || (mutedChannels?.size ?? 0) > 0;

  const isRowAudiblyMuted = (idx: number): boolean => (
    soloChannel !== null ? idx !== soloChannel : (mutedChannels?.has(idx) ?? false)
  );

  const stepGridRows: StepGridRow[] = rows.map((r, idx) => ({
    ...r,
    muted: isRowAudiblyMuted(r.channelIndex ?? idx),
  }));
  const ringRows = rows.map((r) => ({
    label: r.short,
    cells: r.steps as number[],
    cursor: r.cursor,
  }));

  const unitLabel = stepUnit === 2 ? 'halves'
    : stepUnit === 8 ? 'eighths'
    : stepUnit === 16 ? 'sixteenths'
    : 'quarters';

  return (
    <div className="bf-pattern-stage">
      <MeterBar
        timeSig={timeSig}
        steps={stepsPerBar}
        stepUnit={stepUnit}
        grouping={grouping}
        onSelectMeter={onSelectMeter}
      />

      <div className="bf-grid-head">
        <div className="bf-view-switch" role="tablist" aria-label="Grid view">
          {(['circular', 'linear', 'pill'] as GridView[]).map((v) => (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={view === v}
              className={`bf-view-btn ${view === v ? 'on' : ''}`}
              onClick={() => onViewChange(v)}
            >
              {v}
            </button>
          ))}
        </div>

        <div className="bf-grouping-switch">
          <span className="bf-mini-label">{t('meter.grouping')}</span>
          {groupingOptions.map((g, i) => (
            <button
              key={i}
              type="button"
              className={`bf-group-btn ${g.join('+') === grouping.join('+') ? 'on' : ''}`}
              onClick={() => onGroupingChange(g)}
            >
              {g.join('+')}
            </button>
          ))}
          {extraGroupingControls}
        </div>
      </div>

      <div className="bf-grid-stage">
        {view === 'circular' && (
          <CircularGrid
            stepsPerBar={stepsPerBar}
            grouping={grouping}
            rows={ringRows}
            size={Math.min(440, Math.max(340, stepsPerBar * 24 + 80))}
            onToggle={onToggleCell}
          />
        )}
        {view === 'linear' && (
          <StepGrid
            rows={stepGridRows}
            headCursor={headCursor}
            stepsPerBar={stepsPerBar}
            grouping={grouping}
            onToggleCell={onToggleCell}
          />
        )}
        {view === 'pill' && (
          <PillGrid
            stepsPerBar={stepsPerBar}
            grouping={grouping}
            rows={ringRows}
            onToggle={onToggleCell}
          />
        )}
      </div>

      {mnemonics && mnemonics.length === stepsPerBar && (
        <div className="bf-mnemonics" aria-label="Spoken rhythm syllables">
          {mnemonics.map((syl, i) => {
            const isNow = i === headCursor;
            const isRest = syl === '·' || syl === '-' || syl === '';
            return (
              <span
                key={i}
                className={`bf-mnemonic-cell ${isNow ? 'now' : ''} ${isRest ? 'rest' : ''}`}
              >
                {syl || '·'}
              </span>
            );
          })}
        </div>
      )}

      {rows.length > 1 && onToggleMute && onToggleSolo && (
        <div className="bf-voice-mixer" role="group" aria-label="Voice mute and solo">
          {rows.map((r, idx) => {
            const chIdx = r.channelIndex ?? idx;
            const isMuted = mutedChannels?.has(chIdx) ?? false;
            const isSolo = soloChannel === chIdx;
            const silenced = isRowAudiblyMuted(chIdx);
            return (
              <div key={chIdx} className={`bf-voice-chip ${silenced ? 'silenced' : ''} ${isSolo ? 'solo' : ''}`}>
                <span className="bf-voice-chip-name" title={r.label}>{r.label}</span>
                <button
                  type="button"
                  className={`bf-voice-ms ${isMuted ? 'on mute' : ''}`}
                  onClick={() => onToggleMute(chIdx)}
                  aria-pressed={isMuted}
                  aria-label={`Mute ${r.label}`}
                  title={`Mute ${r.label}`}
                >
                  M
                </button>
                <button
                  type="button"
                  className={`bf-voice-ms ${isSolo ? 'on solo' : ''}`}
                  onClick={() => onToggleSolo(chIdx)}
                  aria-pressed={isSolo}
                  aria-label={`Solo ${r.label}`}
                  title={`Solo ${r.label}`}
                >
                  S
                </button>
              </div>
            );
          })}
          {hasMuteOrSolo && onClearMuteSolo && (
            <button
              type="button"
              className="bf-voice-clear"
              onClick={onClearMuteSolo}
              title="Unmute all voices"
            >
              all on
            </button>
          )}
        </div>
      )}

      <div className="bf-grid-foot">
        <div className="bf-mini-label">
          {stepsPerBar} steps · {unitLabel}
          {isPoly && ' · polyrhythm'}
        </div>
        {footerActions}
      </div>
    </div>
  );
}
