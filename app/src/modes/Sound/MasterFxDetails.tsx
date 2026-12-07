import { Disclosure } from '../../components/Disclosure';

interface MasterFxDetailsProps {
  reverbSize: number;
  reverbDecay: number;
  delayTime: number;
  delayFeedback: number;
  onReverbSize: (v: number) => void;
  onReverbDecay: (v: number) => void;
  onDelayTime: (v: number) => void;
  onDelayFeedback: (v: number) => void;
}

export function MasterFxDetails({
  reverbSize,
  reverbDecay,
  delayTime,
  delayFeedback,
  onReverbSize,
  onReverbDecay,
  onDelayTime,
  onDelayFeedback,
}: MasterFxDetailsProps) {
  return (
    <Disclosure
      className="bf-sound-fxdetails bf-sound-disclosure-row"
      summaryClassName="bf-sound-fxdetails-head bf-sound-disclosure-head"
      summary={<span className="bf-feel-label">fx details</span>}
    >
      <div className="bf-sound-fxbar bf-sound-fxbar-flat">
        <span className="bf-fx-section">reverb</span>

        <div className="bf-feel-control">
          <span className="bf-feel-label">size {reverbSize.toFixed(1)}s</span>
          <input
            type="range"
            min={0.3}
            max={4}
            step={0.05}
            value={reverbSize}
            onChange={(e) => onReverbSize(Number(e.target.value))}
            aria-label="Reverb size (seconds)"
          />
        </div>

        <div className="bf-feel-control">
          <span className="bf-feel-label">decay {reverbDecay.toFixed(1)}</span>
          <input
            type="range"
            min={1}
            max={6}
            step={0.1}
            value={reverbDecay}
            onChange={(e) => onReverbDecay(Number(e.target.value))}
            aria-label="Reverb decay shape"
          />
        </div>

        <span className="bf-feel-divider" />
        <span className="bf-fx-section">delay</span>

        <div className="bf-feel-control">
          <span className="bf-feel-label">time {Math.round(delayTime * 1000)}ms</span>
          <input
            type="range"
            min={0.02}
            max={1.5}
            step={0.01}
            value={delayTime}
            onChange={(e) => onDelayTime(Number(e.target.value))}
            aria-label="Delay time (seconds)"
          />
        </div>

        <div className="bf-feel-control">
          <span className="bf-feel-label">fb {Math.round(delayFeedback * 100)}%</span>
          <input
            type="range"
            min={0}
            max={0.7}
            step={0.01}
            value={delayFeedback}
            onChange={(e) => onDelayFeedback(Number(e.target.value))}
            aria-label="Delay feedback"
          />
        </div>
      </div>
    </Disclosure>
  );
}
