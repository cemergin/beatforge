import { useState, type ReactNode } from 'react';
import { denomGlyph, parseTimeSigDenom } from '../../audio/tempo';
import { useT } from '../../i18n';

interface Props {
  /** "Natural" BPM — the rate at the time signature's denominator
   *  (e.g., quarter BPM for 4/4, eighth BPM for 9/8). The mode converts
   *  this to step BPM at the engine boundary. */
  bpm: number;
  setBpm: (next: number | ((prev: number) => number)) => void;
  onTap: () => void;
  tapArmed: boolean;
  countingIn?: boolean;
  /** Full time signature, e.g. "4/4", "9/8". Drives the primary glyph. */
  timeSig: string;
  /** Slot rendered between the slider and the counting-in badge — Practice
   *  fills this with BeatDots; Studio leaves it empty. */
  children?: ReactNode;
  /** Slider range, in natural BPM. */
  min?: number;
  max?: number;
  /** Pattern's default natural BPM — enables 50% / 75% / 100% quick tempo chips. */
  baseBpm?: number;
}

// Companion-row note values to show beneath the primary glyph.
// Filtered down to the ones != primary at render time.
const COMPANION_DENOMS = [4, 8, 16] as const;

export function BpmHero({
  bpm, setBpm, onTap, tapArmed, countingIn, timeSig,
  children, min = 30, max = 400, baseBpm,
}: Props) {
  const t = useT();
  const denom = parseTimeSigDenom(timeSig);
  const glyph = denomGlyph(denom);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(String(bpm));

  const commitDraft = () => {
    setEditing(false);
    const parsed = Math.round(Number(draft));
    if (Number.isFinite(parsed) && parsed > 0) {
      setBpm(Math.max(min, Math.min(max, parsed)));
    }
  };

  // Convert the primary BPM (at `denom`) into the BPM at each companion
  // denomination: bpmAtX = bpm × X / denom.
  const companions = COMPANION_DENOMS
    .filter((d) => d !== denom)
    .map((d) => ({ glyph: denomGlyph(d), value: Math.round((bpm * d) / denom) }));

  return (
    <div className={`bf-bpm-hero ${countingIn ? 'counting-in' : ''}`}>
      <div className="bf-bpm-display">
        <span className="bf-bpm-glyph" aria-hidden="true">{glyph}</span>
        <span className="bf-bpm-eq" aria-hidden="true">=</span>
        {editing ? (
          <input
            type="number"
            className="bf-bpm-num-input"
            value={draft}
            min={min}
            max={max}
            aria-label={t('bpm_hero.bpm_aria', { glyph })}
            autoFocus
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commitDraft}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); commitDraft(); }
              if (e.key === 'Escape') { e.preventDefault(); setEditing(false); }
            }}
          />
        ) : (
          <button
            type="button"
            className="bf-bpm-num bf-bpm-num-btn"
            onClick={() => { setDraft(String(bpm)); setEditing(true); }}
            title="Click to type BPM (or use ↑/↓ arrows, Shift+↑/↓ for ±10)"
            aria-label={`${bpm} BPM — click to edit`}
          >
            {bpm}
          </button>
        )}
      </div>
      <div className="bf-bpm-unit" title={t('bpm_hero.unit_title', { glyph, timeSig })}>
        {t('bpm_hero.unit_label', { timeSig })}
      </div>
      <div className="bf-bpm-conversions" aria-label={t('bpm_hero.conversions')}>
        {companions.map((c, i) => (
          <span key={c.glyph} className="bf-bpm-conversion-item">
            {i > 0 && <span className="bf-bpm-conversions-sep">·</span>}
            {c.glyph} {c.value}
          </span>
        ))}
      </div>
      <div className="bf-bpm-controls">
        <button
          onClick={() => setBpm((b) => Math.max(min, b - 5))}
          aria-label="Decrease BPM by 5"
          title="−5 BPM"
          type="button"
          className="bf-bpm-nudge"
        >
          −5
        </button>
        <button
          onClick={() => setBpm((b) => Math.max(min, b - 1))}
          aria-label={t('bpm_hero.decrease')}
          title="−1 BPM (↓)"
          type="button"
        >
          −
        </button>
        <input
          type="range"
          min={min}
          max={max}
          value={bpm}
          aria-label={t('bpm_hero.bpm_aria', { glyph })}
          onChange={(e) => setBpm(Number(e.target.value))}
        />
        <button
          onClick={() => setBpm((b) => Math.min(max, b + 1))}
          aria-label={t('bpm_hero.increase')}
          title="+1 BPM (↑)"
          type="button"
        >
          +
        </button>
        <button
          onClick={() => setBpm((b) => Math.min(max, b + 5))}
          aria-label="Increase BPM by 5"
          title="+5 BPM"
          type="button"
          className="bf-bpm-nudge"
        >
          +5
        </button>
        <button
          className={`bf-bpm-tap ${tapArmed ? 'armed' : ''}`}
          onClick={onTap}
          title={t('bpm_hero.tap_title')}
          aria-label={t('bpm_hero.tap_label')}
          type="button"
        >
          t
        </button>
      </div>
      {baseBpm !== undefined && baseBpm > 0 && (
        <div className="bf-bpm-scales" role="group" aria-label="Tempo scale presets">
          {([0.5, 0.75, 1] as const).map((scale) => {
            const target = Math.max(min, Math.min(max, Math.round(baseBpm * scale)));
            const active = Math.abs(bpm - target) <= 1;
            return (
              <button
                key={scale}
                type="button"
                className={`bf-bpm-scale-chip ${active ? 'on' : ''}`}
                onClick={() => setBpm(target)}
                title={`Set tempo to ${Math.round(scale * 100)}% (${target} BPM)`}
              >
                {Math.round(scale * 100)}%
              </button>
            );
          })}
        </div>
      )}
      {children}
      {countingIn && <div className="bf-counting-in-badge">{t('bpm_hero.counting_in')}</div>}
    </div>
  );
}
