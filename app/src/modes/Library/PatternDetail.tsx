import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ALL_VOICES,
  KIT_GROUPS,
  KIT_LABELS,
  isSavedUserPattern,
  trackMeta,
  type KitId,
  type Pattern,
  type VoiceId,
} from '../../patterns/types';
import { KIT_VOICE_LABELS } from '../../audio/runtime/kit-presets';
import { naturalTempo } from '../../audio/tempo';
import { PATTERNS, patternById } from '../../patterns/seed';
import { GROUP_COLORS, groupIndexForStep } from '../../components/visual-helpers';
import { useT, useLang } from '../../i18n';
import { REGION_BY_ID, localizedRegion } from './regions';
import { sameGrouping, sameRegion, similarGroove } from './relatedRhythms';
import { lineagesForPattern } from './lineages';

const DEFAULT_VOICE_SHORT: Record<VoiceId, string> = {
  KK: 'Kick',
  SN: 'Snare',
  HH: 'Hat',
  OH: 'Open',
  CP: 'Clap',
};

interface Props {
  pattern: Pattern;
  starred: boolean;
  onToggleStar: (id: string) => void;
  isPlaying: boolean;
  previewStep: number;
  previewScale: 0.5 | 0.75 | 1;
  previewKit: KitId;
  kitLocked: boolean;
  onTogglePlay: (pattern: Pattern) => void;
  onChangeScale: (scale: 0.5 | 0.75 | 1) => void;
  onChangeKit: (kit: KitId | 'auto') => void;
  onPrev?: () => void;
  onNext?: () => void;
  navIndex?: number;
  navTotal?: number;
  onClose: () => void;
  onOpenPattern: (id: string) => void;
  onLoadInPractice: (id: string) => void;
  onOpenInStudio?: (pattern: Pattern) => void;
}

export function PatternDetail({
  pattern,
  starred,
  onToggleStar,
  isPlaying,
  previewStep,
  previewScale,
  previewKit,
  kitLocked,
  onTogglePlay,
  onChangeScale,
  onChangeKit,
  onPrev,
  onNext,
  navIndex = -1,
  navTotal = 0,
  onClose,
  onOpenPattern,
  onLoadInPractice,
  onOpenInStudio,
}: Props) {
  const t = useT();
  const { lang } = useLang();
  const [shareToast, setShareToast] = useState<string | null>(null);

  const tempo = useMemo(
    () => naturalTempo(pattern.bpm.default, pattern.stepUnit, pattern.timeSig),
    [pattern.bpm.default, pattern.stepUnit, pattern.timeSig],
  );

  const copyShareLink = useCallback(async () => {
    try {
      const { buildSmartShareUrl } = await import('../../patterns/serialize');
      const seedIds = new Set(PATTERNS.map((p) => p.id));
      const url = await buildSmartShareUrl(pattern, (id) => seedIds.has(id));
      await navigator.clipboard.writeText(url);
      setShareToast(t('detail.link_copied'));
    } catch {
      setShareToast(t('detail.copy_failed'));
    }
    window.setTimeout(() => setShareToast(null), 1500);
  }, [pattern, t]);

  const related = useMemo(() => ({
    grouping: sameGrouping(pattern, PATTERNS).slice(0, 6),
    region: sameRegion(pattern, PATTERNS).slice(0, 6),
    groove: similarGroove(pattern, PATTERNS, 5),
  }), [pattern]);
  const lineages = useMemo(() => lineagesForPattern(pattern.id), [pattern.id]);

  // Escape closes inspector; Left/Right arrows step through filtered results.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const inField = el && (
        el.tagName === 'INPUT'
        || el.tagName === 'TEXTAREA'
        || el.tagName === 'SELECT'
        || el.isContentEditable
      );
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (inField) return;
      if (e.key === 'ArrowLeft' && onPrev) {
        e.preventDefault();
        onPrev();
      } else if (e.key === 'ArrowRight' && onNext) {
        e.preventDefault();
        onNext();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, onPrev, onNext]);

  const voiceRows = useMemo(() => {
    const kitNames = KIT_VOICE_LABELS[previewKit];
    return ALL_VOICES
      .filter((v) => pattern.tracks[v] !== undefined)
      .map((v) => {
        const meta = trackMeta(pattern.tracks[v]!, pattern.steps);
        return {
          id: v,
          label: kitNames?.[v] ?? DEFAULT_VOICE_SHORT[v],
          steps: meta.pattern,
          isPoly: meta.subdivisions !== pattern.steps,
        };
      });
  }, [pattern, previewKit]);

  const region = REGION_BY_ID[pattern.region];
  const isUser = isSavedUserPattern(pattern);

  return (
    <>
      <div
        className="bf-inspector-backdrop"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        className="bf-lib-inspector"
        aria-label={`Details for ${pattern.name}`}
      >
        <div className="bf-inspector-top">
          <div className="bf-inspector-nav">
            {onPrev && onNext && navTotal > 1 && (
              <div className="bf-inspector-stepper" role="group" aria-label="Navigate results">
                <button
                  type="button"
                  className="bf-step-nav-btn"
                  onClick={onPrev}
                  title="Previous rhythm (←)"
                  aria-label="Previous rhythm"
                >
                  ←
                </button>
                <span className="bf-step-nav-pos">
                  {navIndex >= 0 ? `${navIndex + 1} / ${navTotal}` : `${navTotal}`}
                </span>
                <button
                  type="button"
                  className="bf-step-nav-btn"
                  onClick={onNext}
                  title="Next rhythm (→)"
                  aria-label="Next rhythm"
                >
                  →
                </button>
              </div>
            )}
          </div>
          <div className="bf-inspector-top-right">
            <button
              className={`bf-star ${starred ? 'on' : ''}`}
              onClick={() => onToggleStar(pattern.id)}
              type="button"
              title={starred ? t('practice.unstar_title') : t('practice.star_title')}
              aria-label={starred ? t('practice.unstar_label') : t('practice.star_label')}
              aria-pressed={starred}
            >
              {starred ? '★' : '☆'}
            </button>
            <button
              className="bf-modal-x"
              onClick={onClose}
              type="button"
              aria-label={t('common.close')}
              title="Close inspector (Esc)"
            >
              ×
            </button>
          </div>
        </div>

        <div className="bf-inspector-head">
          <h2 className="bf-inspector-title">{pattern.name}</h2>
          <div className="bf-inspector-sub">
            {isUser ? 'My Pattern · Saved locally' : `${pattern.origin} · ${pattern.tradition}`}
          </div>
          <div className="bf-detail-meta">
            <span className={`bf-source-flag ${isUser ? 'saved' : 'library'}`}>
              {isUser ? 'My Pattern' : 'Library'}
            </span>
            <span className="bf-meta-badge">{pattern.timeSig}</span>
            <span className="bf-meta-badge alt">{pattern.grouping.join('+')}</span>
            <span className="bf-meta-badge alt">{tempo.glyph}={Math.round(tempo.value * previewScale)}</span>
            {!isUser && region && (
              <span className="bf-meta-badge alt" style={{ color: region.color }}>
                {localizedRegion(region, lang).short}
              </span>
            )}
            {pattern.poly && <span className="bf-poly-badge">poly</span>}
          </div>
        </div>

        {/* Dedicated live audition & visual step-matrix strip */}
        <div className="bf-inspector-audition">
          <div className="bf-inspector-controls">
            <button
              className={`bf-play bf-detail-play ${isPlaying ? 'on' : ''}`}
              onClick={() => onTogglePlay(pattern)}
              type="button"
              title="Play / Stop preview (Space)"
            >
              {isPlaying ? (
                <span><span className="bf-stop-ico" /> {t('detail.stop_preview')}</span>
              ) : (
                <span><span className="bf-play-ico" /> {t('detail.play_preview')}</span>
              )}
            </button>
            <div className="bf-detail-speed" role="group" aria-label="Preview speed">
              {([0.5, 0.75, 1] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  className={`bf-bpm-scale-chip ${previewScale === s ? 'on' : ''}`}
                  onClick={() => onChangeScale(s)}
                  title={`Preview at ${Math.round(s * 100)}% (${Math.round(tempo.value * s)} BPM)`}
                >
                  {Math.round(s * 100)}%
                </button>
              ))}
            </div>
            <select
              className="bf-detail-kit-select"
              value={kitLocked ? previewKit : 'auto'}
              onChange={(e) => onChangeKit(e.target.value as KitId | 'auto')}
              aria-label="Preview kit"
              title="Use each rhythm's native kit (Auto) or lock a specific kit across previews"
            >
              <option value="auto">Auto ({KIT_LABELS[pattern.defaultKit] ?? pattern.defaultKit})</option>
              {KIT_GROUPS.map((g) => (
                <optgroup key={g.label} label={g.label}>
                  {g.kits.map((k) => (
                    <option key={k} value={k}>
                      {KIT_LABELS[k]}{k === pattern.defaultKit ? ' ★' : ''}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>

          {/* Live multi-track visual step matrix */}
          <div className="bf-mini-matrix" aria-label="Pattern track overview">
            {voiceRows.map((row) => (
              <div key={row.id} className="bf-mini-matrix-row">
                <span className="bf-mini-matrix-label" title={row.label}>{row.label}</span>
                <div className="bf-mini-matrix-cells">
                  {row.steps.map((vel, i) => {
                    const gi = row.isPoly
                      ? i % GROUP_COLORS.length
                      : groupIndexForStep(i, pattern.grouping);
                    const color = GROUP_COLORS[gi % GROUP_COLORS.length];
                    const isNow = isPlaying && !row.isPoly && i === previewStep;
                    return (
                      <span
                        key={i}
                        className={`bf-mini-cell ${vel === 2 ? 'accent' : vel === 1 ? 'ghost' : ''} ${isNow ? 'now' : ''}`}
                        style={vel > 0 ? { background: color } : undefined}
                      />
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="bf-detail-scroll">
          {pattern.mnemonics && pattern.mnemonics.length > 0 && (
            <section className="bf-detail-section">
              <h3 className="bf-detail-h">Spoken syllables</h3>
              <div className="bf-mnemonics is-detail" aria-label="Spoken rhythm syllables">
                {pattern.mnemonics.map((syl, i) => {
                  const isNow = isPlaying && i === previewStep;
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
            </section>
          )}

          {pattern.story && (
            <section className="bf-detail-section">
              <h3 className="bf-detail-h">{t('practice.story_heading')}</h3>
              <p className="bf-detail-story">{pattern.story}</p>
            </section>
          )}

          {pattern.instruments && pattern.instruments.length > 0 && (
            <section className="bf-detail-section">
              <h3 className="bf-detail-h">{t('detail.instruments_title')}</h3>
              <div className="bf-detail-tags">
                {pattern.instruments.map((ins) => (
                  <span key={ins} className="bf-tag-chip">{ins}</span>
                ))}
              </div>
            </section>
          )}

          {lineages.length > 0 && (
            <section className="bf-detail-section">
              <h3 className="bf-detail-h">Rhythmic lineage</h3>
              <div className="bf-lineage-list">
                {lineages.map((lin) => (
                  <div key={lin.id} className="bf-lineage-card">
                    <div className="bf-lineage-title">{lin.title}</div>
                    <p className="bf-lineage-summary">{lin.summary}</p>
                    <ol className="bf-lineage-chain">
                      {lin.chain.map((node) => {
                        const target = patternById(node.id);
                        if (!target) return null;
                        const isSelf = node.id === pattern.id;
                        return (
                          <li key={node.id} className="bf-lineage-step">
                            <button
                              type="button"
                              className={`bf-lineage-node ${isSelf ? 'is-current' : ''}`}
                              onClick={() => { if (!isSelf) onOpenPattern(node.id); }}
                              disabled={isSelf}
                              title={node.note}
                            >
                              <span className="bf-lineage-name">{target.name}</span>
                              <span className="bf-lineage-note">{node.note}</span>
                            </button>
                          </li>
                        );
                      })}
                    </ol>
                  </div>
                ))}
              </div>
            </section>
          )}

          {pattern.tags.length > 0 && (
            <section className="bf-detail-section">
              <div className="bf-detail-tags">
                {pattern.tags.map((tag) => (
                  <span key={tag} className="bf-tag-chip">#{tag}</span>
                ))}
              </div>
            </section>
          )}

          <section className="bf-detail-section">
            <h3 className="bf-detail-h">{t('detail.related_title')}</h3>
            <RelatedRow
              label={t('detail.same_grouping', { grouping: pattern.grouping.join('+') })}
              items={related.grouping}
              onPick={onOpenPattern}
            />
            <RelatedRow
              label={t('detail.same_region', { region: region ? localizedRegion(region, lang).short : pattern.region })}
              items={related.region}
              onPick={onOpenPattern}
            />
            <RelatedRow
              label={t('detail.similar_groove')}
              items={related.groove}
              onPick={onOpenPattern}
            />
            {pattern.relatedIds && pattern.relatedIds.length > 0 && (
              <RelatedRow
                label={t('detail.hand_curated')}
                items={pattern.relatedIds.map(patternById).filter((p): p is Pattern => !!p)}
                onPick={onOpenPattern}
              />
            )}
          </section>
        </div>

        <div className="bf-detail-actions">
          <button
            className="bf-chip on bf-detail-primary"
            onClick={() => onLoadInPractice(pattern.id)}
            type="button"
          >
            {t('detail.load_practice')} →
          </button>
          <button
            className="bf-chip ghost"
            onClick={() => onOpenInStudio?.(pattern)}
            disabled={!onOpenInStudio}
            title={onOpenInStudio ? t('detail.studio_hint') : t('detail.studio_disabled')}
            type="button"
          >
            {t('detail.open_studio')} →
          </button>
          <button
            className="bf-chip ghost"
            onClick={copyShareLink}
            type="button"
            title={t('detail.share_title')}
          >
            {shareToast ?? t('detail.share_link')}
          </button>
        </div>
      </aside>
    </>
  );
}

interface RelatedRowProps {
  label: string;
  items: Pattern[];
  onPick: (id: string) => void;
}

function RelatedRow({ label, items, onPick }: RelatedRowProps) {
  if (items.length === 0) return null;
  return (
    <div className="bf-related-row">
      <div className="bf-related-label">{label}</div>
      <div className="bf-related-chips">
        {items.map((p) => (
          <button
            key={p.id}
            className="bf-strip-chip"
            onClick={() => onPick(p.id)}
            type="button"
          >
            {p.name}
          </button>
        ))}
      </div>
    </div>
  );
}
