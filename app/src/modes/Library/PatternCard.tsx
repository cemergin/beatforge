import { memo } from 'react';
import { KIT_LABELS, isSavedUserPattern, type Pattern } from '../../patterns/types';
import { BeatDots } from '../../components/BeatDots';
import { naturalTempo } from '../../audio/tempo';
import { REGION_BY_ID } from './regions';

interface Props {
  pattern: Pattern;
  starred?: boolean;
  isSelected?: boolean;
  isPlaying?: boolean;
  currentStep?: number;
  onClick?: (id: string) => void;
  onTogglePlay?: (pattern: Pattern) => void;
  onToggleStar?: (id: string) => void;
  onPractice?: (id: string) => void;
  onStudio?: (pattern: Pattern) => void;
}

// Memoized — Library re-renders on every keystroke in search /
// filter chip click / page change. Only the active playing card receives
// a non-negative `currentStep` prop so the other 35 cards never re-render
// on rAF playback ticks.
function PatternCardImpl({
  pattern,
  starred,
  isSelected = false,
  isPlaying = false,
  currentStep = -1,
  onClick,
  onTogglePlay,
  onToggleStar,
  onPractice,
  onStudio,
}: Props) {
  const region = REGION_BY_ID[pattern.region];
  const isUser = isSavedUserPattern(pattern);
  const tempo = naturalTempo(pattern.bpm.default, pattern.stepUnit, pattern.timeSig);
  return (
    <article
      className={`bf-lib-tile ${isSelected ? 'is-selected' : ''} ${isPlaying ? 'is-playing' : ''} ${isUser ? 'is-user' : ''}`}
      onClick={() => onClick?.(pattern.id)}
    >
      <div className="bf-lib-tile-head">
        {onTogglePlay && (
          <button
            type="button"
            className={`bf-tile-play ${isPlaying ? 'on' : ''}`}
            onClick={(e) => {
              e.stopPropagation();
              onTogglePlay(pattern);
            }}
            title={isPlaying ? `Stop ${pattern.name}` : `Preview ${pattern.name}`}
            aria-label={isPlaying ? `Stop ${pattern.name}` : `Preview ${pattern.name}`}
            aria-pressed={isPlaying}
          >
            {isPlaying ? '■' : '▶'}
          </button>
        )}
        <button
          type="button"
          className="bf-lib-tile-open"
          onClick={(e) => { e.stopPropagation(); onClick?.(pattern.id); }}
        >
          <span className="bf-lib-tile-name">{pattern.name}</span>
          <span className="bf-lib-tile-origin">{isUser ? 'Saved by you' : pattern.origin}</span>
        </button>
        <div className="bf-lib-tile-badges">
          <span className={`bf-source-flag ${isUser ? 'saved' : 'library'}`}>
            {isUser ? 'My Pattern' : 'Library'}
          </span>
          {onToggleStar && (
            <button
              type="button"
              className={`bf-star ${starred ? 'on' : ''}`}
              onClick={(e) => {
                e.stopPropagation();
                onToggleStar(pattern.id);
              }}
              title={starred ? 'Unstar' : 'Star'}
              aria-label={starred ? 'Unstar pattern' : 'Star pattern'}
              aria-pressed={starred}
            >
              {starred ? '★' : '☆'}
            </button>
          )}
        </div>
      </div>

      <div className="bf-lib-tile-dots">
        <BeatDots grouping={pattern.grouping} currentStep={isPlaying ? currentStep : -1} size={10} />
      </div>

      <div className="bf-lib-tile-meta">
        <span className="bf-meta-badge">{pattern.timeSig}</span>
        <span className="bf-meta-badge alt">{pattern.grouping.join('+')}</span>
        {pattern.poly && <span className="bf-poly-badge">poly</span>}
      </div>
      <div className="bf-lib-tile-meta">
        <span className="bf-lib-bpm">{tempo.glyph}={tempo.value}</span>
        {!isUser && (
          <span
            className="bf-lib-region-chip"
            style={{ color: region?.color }}
          >
            {region?.short ?? pattern.region}
          </span>
        )}
        <span className="bf-meta-badge alt">{KIT_LABELS[pattern.defaultKit] ?? pattern.defaultKit}</span>
      </div>
      {(onPractice || onStudio) && (
        <div className="bf-lib-tile-actions">
          {onPractice && (
            <button
              type="button"
              className="bf-tile-act primary"
              onClick={(e) => { e.stopPropagation(); onPractice(pattern.id); }}
              title="Open directly in Practice"
            >
              Practice →
            </button>
          )}
          {onStudio && (
            <button
              type="button"
              className="bf-tile-act"
              onClick={(e) => { e.stopPropagation(); onStudio(pattern); }}
              title="Open directly in Studio"
            >
              Studio →
            </button>
          )}
        </div>
      )}
    </article>
  );
}

export const PatternCard = memo(PatternCardImpl);
