import { useCallback, useMemo, useState } from 'react';
import { SUBDIVISION_OPTIONS } from './studioHelpers';

/** Free-form grouping editor — comma/+/space separated integers.
 *  Keyed by parent grouping string so external grouping changes reset
 *  its internal text state without effect-driven sync. */
export function GroupingTextEditor({
  initialText,
  stepsPerBar,
  onApply,
}: {
  initialText: string;
  stepsPerBar: number;
  onApply: (parts: number[]) => void;
}) {
  const [text, setText] = useState(initialText);
  const parsed = useMemo(
    () => text
      .split(/[,+\s]+/)
      .filter(Boolean)
      .map(Number)
      .filter((n) => Number.isFinite(n) && n > 0),
    [text],
  );
  const sum = parsed.reduce((a, b) => a + b, 0);
  const commit = useCallback(() => {
    if (parsed.length === 0) return;
    onApply(parsed);
  }, [parsed, onApply]);
  return (
    <>
      <input
        type="text"
        className="bf-sound-grouping-input"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit();
            (e.target as HTMLInputElement).blur();
          }
        }}
        placeholder="e.g. 2,2,3"
        aria-label="Custom grouping"
        title={`Type a custom grouping (currently sums to ${sum})`}
      />
      <span
        className={`bf-sound-grouping-sum ${sum === stepsPerBar ? 'ok' : 'pending'}`}
        title={`Sum of ${parsed.join('+') || '0'} = ${sum}`}
      >
        = {sum}
      </span>
    </>
  );
}

/** Picks a channel's subdivision count. "main" uses global stepsPerBar;
 *  any other value puts the channel in polyrhythm mode. */
export function SubdivisionsBadge({
  value,
  mainSteps,
  onChange,
}: {
  value: number;
  mainSteps: number;
  onChange: (n: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const isPoly = value !== mainSteps;
  return (
    <div className="bf-sound-subdiv">
      <button
        type="button"
        className={`bf-sound-subdiv-btn ${isPoly ? 'poly' : ''}`}
        onClick={() => setOpen((o) => !o)}
        title="Subdivisions (polyrhythm)"
      >
        ÷{value}{isPoly && <span className="bf-sound-subdiv-ratio"> :{mainSteps}</span>}
      </button>
      {open && (
        <div className="bf-sound-subdiv-menu">
          <button
            type="button"
            className={!isPoly ? 'on' : ''}
            onClick={() => { onChange(mainSteps); setOpen(false); }}
          >
            main (÷{mainSteps})
          </button>
          {SUBDIVISION_OPTIONS.filter((n) => n !== mainSteps).map((n) => (
            <button
              key={n}
              type="button"
              className={value === n ? 'on' : ''}
              onClick={() => { onChange(n); setOpen(false); }}
            >
              ÷{n}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
