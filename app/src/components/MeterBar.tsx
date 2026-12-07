import { findGrouping } from '../modes/Sound/grouping';
import type { StepUnit } from '../patterns/types';

interface MeterPreset {
  label: string;
  timeSig: string;
  grouping: number[];
  stepUnit: StepUnit;
}

const METER_PRESETS: readonly MeterPreset[] = [
  { label: '4/4',  timeSig: '4/4',  grouping: [4, 4, 4, 4],    stepUnit: 16 },
  { label: '3/4',  timeSig: '3/4',  grouping: [4, 4, 4],       stepUnit: 16 },
  { label: '5/4',  timeSig: '5/4',  grouping: [6, 4],          stepUnit: 8  },
  { label: '6/8',  timeSig: '6/8',  grouping: [3, 3],          stepUnit: 8  },
  { label: '5/8',  timeSig: '5/8',  grouping: [2, 3],          stepUnit: 8  },
  { label: '7/8',  timeSig: '7/8',  grouping: [2, 2, 3],       stepUnit: 8  },
  { label: '9/8',  timeSig: '9/8',  grouping: [2, 2, 2, 3],    stepUnit: 8  },
  { label: '11/8', timeSig: '11/8', grouping: [2, 2, 3, 2, 2], stepUnit: 8  },
  { label: '12/8', timeSig: '12/8', grouping: [3, 3, 3, 3],    stepUnit: 8  },
];

const DENOM_OPTIONS: readonly StepUnit[] = [4, 8, 16];

export interface MeterSelection {
  timeSig: string;
  steps: number;
  stepUnit: StepUnit;
  grouping: number[];
}

interface MeterBarProps {
  timeSig: string;
  steps: number;
  stepUnit: StepUnit;
  grouping: readonly number[];
  onSelectMeter: (next: MeterSelection) => void;
}

/** Shared meter switcher used by both Practice and Studio — jump between
 *  4/4, 5/4, 7/8, 9/8, etc. or dial any custom 1..24 step meter inline. */
export function MeterBar({ timeSig, steps, stepUnit, grouping: curGrouping, onSelectMeter }: MeterBarProps) {
  const applyCustom = (nextSteps: number, nextUnit: StepUnit) => {
    const clamped = Math.max(1, Math.min(24, Math.round(nextSteps)));
    const grouping = findGrouping(clamped, curGrouping);
    let sig = `${clamped}/${nextUnit}`;
    if (nextUnit === 16 && clamped % 4 === 0) sig = `${clamped / 4}/4`;
    else if (nextUnit === 8 && clamped % 2 === 0 && clamped <= 10 && clamped !== 6) sig = `${clamped / 2}/4`;
    onSelectMeter({ timeSig: sig, steps: clamped, stepUnit: nextUnit, grouping });
  };

  return (
    <div className="bf-meter-bar" role="toolbar" aria-label="Meter">
      <div className="bf-meter-presets">
        {METER_PRESETS.map((m) => {
          const mSteps = m.grouping.reduce((a, b) => a + b, 0);
          const active = timeSig === m.timeSig && steps === mSteps && stepUnit === m.stepUnit;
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
              title={`Switch to ${m.label} (${m.grouping.join('+')})`}
            >
              {m.label}
            </button>
          );
        })}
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
          disabled={steps >= 24}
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
