import { useCallback, useEffect, useMemo, useState } from 'react';
import type { SoundEngine } from '../../audio/runtime/sound-engine';
import { KIT_GROUPS, KIT_LABELS, type KitId, type Pattern } from '../../patterns/types';
import { naturalTempo } from '../../audio/tempo';
import { PATTERNS, patternById } from '../../patterns/seed';
import { BeatDots } from '../../components/BeatDots';
import { useT, useLang } from '../../i18n';
import { isHighlighted, toggleHighlight } from '../../lib/storage';
import { REGION_BY_ID, localizedRegion } from './regions';
import { sameGrouping, sameRegion, similarGroove } from './relatedRhythms';
import { lineagesForPattern } from './lineages';

interface Props {
  pattern: Pattern;
  engine: SoundEngine;
  onClose: () => void;
  onOpenPattern: (id: string) => void;
  onLoadInPractice: (id: string) => void;
  onOpenInStudio?: (pattern: Pattern) => void;
}

export function PatternDetail({
  pattern, engine, onClose, onOpenPattern, onLoadInPractice, onOpenInStudio,
}: Props) {
  const t = useT();
  const { lang } = useLang();
  const [starred, setStarred] = useState<boolean>(() => isHighlighted(pattern.id));
  const [previewing, setPreviewing] = useState(false);
  const [previewScale, setPreviewScale] = useState<0.5 | 0.75 | 1>(1);
  const [previewKit, setPreviewKit] = useState<KitId>(pattern.defaultKit);
  const [previewStep, setPreviewStep] = useState(-1);
  const [shareToast, setShareToast] = useState<string | null>(null);
  const tempo = useMemo(
    () => naturalTempo(pattern.bpm.default, pattern.stepUnit, pattern.timeSig),
    [pattern.bpm.default, pattern.stepUnit, pattern.timeSig],
  );

  // One smart share: short ?pattern=<id> for seed library entries,
  // ?p=<hash> for anything the recipient can't look up themselves.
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

  // Stop preview on unmount or when switching to a related pattern.
  useEffect(() => {
    return () => {
      engine.stop();
    };
  }, [engine, pattern.id]);

  // Animate BeatDots live while previewing so beat 1 + groupings are immediately legible.
  useEffect(() => {
    if (!previewing) return;
    let raf = 0;
    const tick = () => {
      setPreviewStep(engine.audibleStep());
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [engine, previewing]);

  const applyPreviewScale = useCallback((scale: 0.5 | 0.75 | 1) => {
    setPreviewScale(scale);
    if (previewing) {
      engine.setNaturalBpm(Math.max(30, Math.round(tempo.value * scale)), tempo.denom);
    }
  }, [engine, previewing, tempo]);

  const applyPreviewKit = useCallback((nextKit: KitId) => {
    setPreviewKit(nextKit);
    if (previewing) {
      engine.setKit(nextKit);
    }
  }, [engine, previewing]);

  const togglePreview = useCallback(async () => {
    await engine.ensureCtx();
    if (previewing) {
      engine.stop();
      setPreviewing(false);
      setPreviewStep(-1);
    } else {
      // Set kit BEFORE loadPattern so reverb send & presets apply cleanly,
      // and use setNaturalBpm (NOT raw step-BPM!) so previews play at the
      // true musical tempo instead of 2×–4× too fast.
      engine.setKit(previewKit);
      engine.loadPattern(pattern);
      engine.setNaturalBpm(Math.max(30, Math.round(tempo.value * previewScale)), tempo.denom);
      engine.setSwing(pattern.swingable && pattern.swingDefault ? pattern.swingDefault : 0.5);
      engine.start(0);
      setPreviewing(true);
    }
  }, [engine, pattern, previewing, previewKit, previewScale, tempo]);

  const toggleStar = useCallback(() => {
    const next = toggleHighlight(pattern.id);
    setStarred(next.includes(pattern.id));
  }, [pattern.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.code === 'Space') {
        const el = e.target as HTMLElement | null;
        if (
          el
          && (
            el.tagName === 'INPUT'
            || el.tagName === 'TEXTAREA'
            || el.tagName === 'SELECT'
            || el.tagName === 'BUTTON'
            || el.tagName === 'A'
            || el.isContentEditable
          )
        ) return;
        e.preventDefault();
        void togglePreview();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, togglePreview]);

  const loadHere = (id: string) => {
    engine.stop();
    setPreviewing(false);
    setPreviewStep(-1);
    onLoadInPractice(id);
  };

  const openStudioHere = () => {
    if (!onOpenInStudio) return;
    engine.stop();
    setPreviewing(false);
    setPreviewStep(-1);
    onOpenInStudio(pattern);
  };

  const pickRelated = (id: string) => {
    engine.stop();
    setPreviewing(false);
    setPreviewStep(-1);
    onOpenPattern(id);
  };

  const region = REGION_BY_ID[pattern.region];

  return (
    <div className="bf-modal" onClick={onClose} role="dialog" aria-modal="true">
      <div className="bf-modal-body bf-detail" onClick={(e) => e.stopPropagation()}>
        <div className="bf-modal-head">
          <div>
            <div className="bf-detail-headline">
              <h2 className="bf-modal-title">{pattern.name}</h2>
              <button
                className={`bf-star ${starred ? 'on' : ''}`}
                onClick={toggleStar}
                type="button"
                title={starred ? t('practice.unstar_title') : t('practice.star_title')}
                aria-label={starred ? t('practice.unstar_label') : t('practice.star_label')}
              >
                {starred ? '★' : '☆'}
              </button>
            </div>
            <div className="bf-modal-sub">
              {pattern.origin} · {pattern.tradition}
            </div>
          </div>
          <button
            className="bf-modal-x"
            onClick={onClose}
            type="button"
            aria-label={t('common.close')}
          >
            ×
          </button>
        </div>

        <div className="bf-detail-scroll">
          <div className="bf-detail-player">
            <button
              className={`bf-play bf-detail-play ${previewing ? 'on' : ''}`}
              onClick={togglePreview}
              type="button"
            >
              {previewing ? (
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
                  onClick={() => applyPreviewScale(s)}
                  title={`Preview at ${Math.round(s * 100)}% (${Math.round(tempo.value * s)} BPM)`}
                >
                  {Math.round(s * 100)}%
                </button>
              ))}
            </div>
            <select
              className="bf-detail-kit-select"
              value={previewKit}
              onChange={(e) => applyPreviewKit(e.target.value as KitId)}
              aria-label="Preview kit"
              title="Audition this rhythm on any kit"
            >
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
            <BeatDots grouping={pattern.grouping} currentStep={previewing ? previewStep : -1} size={14} />
          </div>

          <div className="bf-detail-meta">
            <span className="bf-meta-badge">{pattern.timeSig}</span>
            <span className="bf-meta-badge alt">{pattern.grouping.join('+')}</span>
            {(() => {
              const tempo = naturalTempo(pattern.bpm.default, pattern.stepUnit, pattern.timeSig);
              return <span className="bf-meta-badge alt">{tempo.glyph}={tempo.value}</span>;
            })()}
            <span className="bf-meta-badge alt">{KIT_LABELS[pattern.defaultKit] ?? pattern.defaultKit}</span>
            {region && (
              <span className="bf-meta-badge alt" style={{ color: region.color }}>
                {localizedRegion(region, lang).label}
              </span>
            )}
            {pattern.poly && <span className="bf-poly-badge">poly</span>}
          </div>

          {pattern.tags.length > 0 && (
            <div className="bf-detail-tags">
              {pattern.tags.map((tag) => (
                <span key={tag} className="bf-tag-chip">#{tag}</span>
              ))}
            </div>
          )}

          {pattern.mnemonics && pattern.mnemonics.length > 0 && (
            <section className="bf-detail-section">
              <h3 className="bf-detail-h">Spoken syllables</h3>
              <div className="bf-mnemonics is-detail" aria-label="Spoken rhythm syllables">
                {pattern.mnemonics.map((syl, i) => {
                  const isNow = previewing && i === previewStep;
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
                              onClick={() => { if (!isSelf) pickRelated(node.id); }}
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

          {pattern.sources && pattern.sources.length > 0 && (
            <section className="bf-detail-section">
              <h3 className="bf-detail-h">{t('detail.sources_title')}</h3>
              <ul className="bf-detail-sources">
                {pattern.sources.map((src) => (
                  <li key={src}>{src}</li>
                ))}
              </ul>
            </section>
          )}

          <section className="bf-detail-section">
            <h3 className="bf-detail-h">{t('detail.related_title')}</h3>
            <RelatedRow
              label={t('detail.same_grouping', { grouping: pattern.grouping.join('+') })}
              items={related.grouping}
              onPick={pickRelated}
            />
            <RelatedRow
              label={t('detail.same_region', { region: region ? localizedRegion(region, lang).short : pattern.region })}
              items={related.region}
              onPick={pickRelated}
            />
            <RelatedRow
              label={t('detail.similar_groove')}
              items={related.groove}
              onPick={pickRelated}
            />
            {pattern.relatedIds && pattern.relatedIds.length > 0 && (
              <RelatedRow
                label={t('detail.hand_curated')}
                items={pattern.relatedIds.map(patternById).filter((p): p is Pattern => !!p)}
                onPick={pickRelated}
              />
            )}
          </section>
        </div>

        <div className="bf-detail-actions">
          <button
            className="bf-chip on bf-detail-primary"
            onClick={() => loadHere(pattern.id)}
            type="button"
          >
            {t('detail.load_practice')} →
          </button>
          <button
            className="bf-chip ghost"
            onClick={openStudioHere}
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
            {t('detail.share_link')}
          </button>
        </div>
      </div>
      {shareToast && (
        <div className="bf-studio-toast" role="status">{shareToast}</div>
      )}
    </div>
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
