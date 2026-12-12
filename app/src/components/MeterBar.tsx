import { findGrouping } from '../modes/Sound/grouping';
import type { StepUnit } from '../patterns/types';

interface MeterPreset {
  label: string;
  timeSig: string;
  grouping: number[];
  stepUnit: StepUnit;
}

/** Native beat definitions — clicking 4/4 starts with 4 quarter-note steps
 *  (3/4 with 3, 5/4 with 5, 6/8 with 6 eighths, etc.). Tap ×2 / ÷2 to
 *  subdivide the grid (4 quarters → 8 eighths → 16 sixteenths) without
 *  changing the time signature or bar duration. */
const METER_PRESETS: readonly MeterPreset[] = [
  { label: '4/4',  timeSig: '4/4',  grouping: [1, 1, 1, 1],    stepUnit: 4 },
  { label: '3/4',  timeSig: '3/4',  grouping: [1, 1, 1],       stepUnit: 4 },
  { label: '5/4',  timeSig: '5/4',  grouping: [3, 2],          stepUnit: 4 },
  { label: '6/8',  timeSig: '6/8',  grouping: [3, 3],          stepUnit: 8 },
  { label: '5/8',  timeSig: '5/8',  grouping: [2, 3],          stepUnit: 8 },
  { label: '7/8',  timeSig: '7/8',  grouping: [2, 2, 3],       stepUnit: 8 },
  { label: '9/8',  timeSig: '9/8',  grouping: [2, 2, 2, 3],    stepUnit: 8 },
  { label: '11/8', timeSig: '11/8', grouping: [2, 2, 3, 2, 2], stepUnit: 8 },
  { label: '12/8', timeSig: '12/8', grouping: [3, 3, 3, 3],    stepUnit: 8 },
];

const DENOM_OPTIONS: readonly StepUnit[] = [4, 8, 16];
const MAX_STEPS = 32;

export interface MeterSelection {
  timeSig: string;
  steps: number;
  stepUnit: StepUnit;
  grouping: number[];
  /** Present when triggered by ×2 or ÷2 definition buttons so callers
   *  can preserve every hit at its exact musical beat position. */
  rescale?: 'double' | 'halve';
}

interface MeterBarProps {
  timeSig: string;
  steps: number;
  stepUnit: StepUnit;
  grouping: readonly number[];
  onSelectMeter: (next: MeterSelection) => void;
}

/** Shared meter switcher used by both Practice and Studio — jump between
 *  4/4, 3/4, 5/4, 7/8, 9/8, etc. at native beat definition, double/halve
 *  grid resolution with ×2 / ÷2, or dial any custom 1..32 step meter. */
export function MeterBar({ timeSig, steps, stepUnit, grouping: curGrouping, onSelectMeter }: MeterBarProps) {
  const applyCustom = (nextSteps: number, nextUnit: StepUnit) => {
    const clamped = Math.max(1, Math.min(MAX_STEPS, Math.round(nextSteps)));
    const grouping = findGrouping(clamped, curGrouping);
    let sig = `${clamped}/${nextUnit}`;
    if (nextUnit === 16 && clamped % 4 === 0) sig = `${clamped / 4}/4`;
    else if (nextUnit === 8 && clamped % 2 === 0 && clamped <= 10 && clamped !== 6) sig = `${clamped / 2}/4`;
    onSelectMeter({ timeSig: sig, steps: clamped, stepUnit: nextUnit, grouping });
  };

  const canDouble = stepUnit < 16 && steps * 2 <= MAX_STEPS;
  const canHalve = stepUnit > 4 && steps >= 2 && steps % 2 === 0;

  const handleDouble = () => {
    if (!canDouble) return;
    const nextUnit = (stepUnit * 2) as StepUnit;
    const nextSteps = steps * 2;
    const nextGrouping = curGrouping.length > 0
      ? curGrouping.map((g) => g * 2)
      : findGrouping(nextSteps, curGrouping);
    onSelectMeter({
      timeSig,
      steps: nextSteps,
      stepUnit: nextUnit,
      grouping: nextGrouping,
      rescale: 'double',
    });
  };

  const handleHalve = () => {
    if (!canHalve) return;
    const nextUnit = (stepUnit / 2) as StepUnit;
    const nextSteps = steps / 2;
    const allEven = curGrouping.length > 0 && curGrouping.every((g) => g >= 2 && g % 2 === 0);
    const nextGrouping = allEven
      ? curGrouping.map((g) => g / 2)
      : findGrouping(nextSteps, curGrouping);
    onSelectMeter({
      timeSig,
      steps: nextSteps,
      stepUnit: nextUnit,
      grouping: nextGrouping,
      rescale: 'halve',
    });
  };

  return (
    <div className="bf-meter-bar" role="toolbar" aria-label="Meter and grid definition">
      <div className="bf-meter-presets">
        {METER_PRESETS.map((m) => {
          const mSteps = m.grouping.reduce((a, b) => a + b, 0);
          const active = timeSig === m.timeSig;
          return (
            <button
              key={m.label}
              type="button"
              className={`bf-meter-chip ${active ? 'on' : ''}`}
              onClick={() => onSelectMeter({
                timeSig: m.timeSig,
                steps: mSteps,
                stepUnit: m.stepUnit,
                grouping: m.grouping.slice(),
              })}
              title={`Switch to ${m.label} (${mSteps} × 1/${m.stepUnit})`}
            >
              {m.label}
            </button>
          );
        })}
      </div>

      <div className="bf-meter-def" role="group" aria-label="Grid definition">
        <button
          type="button"
          className="bf-meter-def-btn"
          onClick={handleHalve}
          disabled={!canHalve}
          title={canHalve ? `Halve definition (${steps / 2} × 1/${stepUnit / 2})` : 'Already at coarsest beat definition'}
          aria-label="Halve grid definition"
        >
          ÷2
        </button>
        <span className="bf-meter-def-readout" title={`Grid definition: ${steps} steps of 1/${stepUnit} notes`}>
          {steps}×1/{stepUnit}
        </span>
        <button
          type="button"
          className="bf-meter-def-btn"
          onClick={handleDouble}
          disabled={!canDouble}
          title={canDouble ? `Double definition (${steps * 2} × 1/${stepUnit * 2})` : 'Maximum grid definition reached'}
          aria-label="Double grid definition"
        >
          ×2
        </button>
      </div>

      <div className="bf-meter-custom" aria-label="Custom steps and subdivision">
        <button
          type="button"
          className="bf-meter-step-btn"
          onClick={() => applyCustom(steps - 1, stepUnit)}
          disabled={steps <= 1}
          aria-label="Decrease steps"
          title="Remove 1 step"
        >
          −
        </button>
        <span className="bf-meter-custom-val" title={`${steps} steps per bar`}>{steps}</span>
        <button
          type="button"
          className="bf-meter-step-btn"
          onClick={() => applyCustom(steps + 1, stepUnit)}
          disabled={steps >= MAX_STEPS}
          aria-label="Increase steps"
          title="Add 1 step"
        >
          +
        </button>
        <span className="bf-meter-slash">/</span>
        <select
          className="bf-meter-unit"
          value={stepUnit}
          onChange={(e) => applyCustom(steps, Number(e.target.value) as StepUnit)}
          aria-label="Step subdivision"
          title="Step note value"
        >
          {DENOM_OPTIONS.map((d) => (
            <option key={d} value={d}>{d}</option>
          ))}
        </select>
      </div>
    </div>
  );
}
