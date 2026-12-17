import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Fuse from 'fuse.js';
import type { SoundEngine } from '../../audio/runtime/sound-engine';
import {
  KIT_GROUPS,
  KIT_LABELS,
  isSavedUserPattern,
  type Difficulty,
  type Genre,
  type KitId,
  type Pattern,
  type RegionId,
} from '../../patterns/types';
import { PATTERNS, patternById } from '../../patterns/seed';
import { naturalTempo } from '../../audio/tempo';
import { BeatDots } from '../../components/BeatDots';
import { listUserPatterns } from '../../lib/db';
import { getHighlights, getRecent, toggleHighlight } from '../../lib/storage';
import { useT, useLang } from '../../i18n';
import { readUrlState } from '../../lib/urlState';
import { Filters } from './Filters';
import {
  applyFilters,
  countActiveFilters,
  DEFAULT_FILTERS,
  sortMetersNumerically,
  type FilterState,
} from './filterState';
import { WorldMap } from './WorldMap';
import { REGION_BY_ID, REGIONS, localizedRegion } from './regions';
import { StarterPaths } from './StarterPaths';
import { PatternCard } from './PatternCard';
import { PatternDetail } from './PatternDetail';
import { localizedPath, STARTER_PATHS, type StarterPath } from './paths';

type DiscoveryTab = 'browse' | 'atlas' | 'paths';
type SortMode = 'default' | 'name' | 'tempo-asc' | 'tempo-desc' | 'difficulty';

const DIFF_ORDER: Record<Difficulty, number> = { beginner: 0, intermediate: 1, advanced: 2 };

interface Props {
  engine: SoundEngine;
  onLoadInPractice: (id: string) => void;
  onOpenInStudio?: (pattern: Pattern) => void;
}

const PATH_PROGRESS_KEY = 'bf_path_progress';
const PAGE_SIZE = 36;

function readPathProgress(): Record<string, number> {
  try {
    const raw = localStorage.getItem(PATH_PROGRESS_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const out: Record<string, number> = {};
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof v === 'number') out[k] = v;
      }
      return out;
    }
  } catch { /* ignore */ }
  return {};
}

function writePathProgress(p: Record<string, number>): void {
  try { localStorage.setItem(PATH_PROGRESS_KEY, JSON.stringify(p)); } catch { /* ignore */ }
}

function normalize(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/** Pull `?detail=<id>` off window.location via the canonical parser
 *  in lib/urlState.ts. Library needs this on every render path
 *  (mount, popstate) since detailId is local Library state, not
 *  threaded through App. */
function readDetailParam(): string | null {
  if (typeof window === 'undefined') return null;
  return readUrlState(window.location.search, { seedExists: () => true }).detail;
}

export function Library({ engine, onLoadInPractice, onOpenInStudio }: Props) {
  const t = useT();
  const { lang } = useLang();
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [discoveryTab, setDiscoveryTab] = useState<DiscoveryTab>('browse');
  const [sortBy, setSortBy] = useState<SortMode>('default');
  const [detailId, setDetailId] = useState<string | null>(() => readDetailParam());
  const [activePath, setActivePath] = useState<StarterPath | null>(null);
  const [regionPreview, setRegionPreview] = useState<RegionId | null>(null);
  // Shared Library audition state — powers inline card play buttons,
  // docked Inspector, and the persistent Bottom Audition Dock so you can
  // preview 20 rhythms seamlessly without opening/closing popups.
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [previewScale, setPreviewScale] = useState<0.5 | 0.75 | 1>(1);
  const [kitOverride, setKitOverride] = useState<KitId | null>(null);
  const [previewStep, setPreviewStep] = useState(-1);

  const [highlights, setHighlights] = useState<string[]>(() => getHighlights());
  const recent = useMemo<string[]>(() => getRecent(), []);
  const [pathProgress, setPathProgress] = useState<Record<string, number>>(
    () => readPathProgress(),
  );
  const [page, setPage] = useState(1);

  // User-saved patterns from IDB. Loaded once on mount via promise-
  // then so the React-19 set-state-in-effect lint stays happy. Also
  // refreshed on focus so saving in Studio + tab-switching here
  // shows the new pattern without a full page reload.
  const [userPatterns, setUserPatterns] = useState<Pattern[]>([]);
  useEffect(() => {
    let active = true;
    const load = () => listUserPatterns()
      .then((list) => { if (active) setUserPatterns(list); })
      .catch(() => { /* IDB unavailable */ });
    load();
    const onFocus = () => load();
    window.addEventListener('focus', onFocus);
    return () => {
      active = false;
      window.removeEventListener('focus', onFocus);
    };
  }, []);

  // Combined corpus — seeds + user patterns. Used everywhere PATTERNS
  // was used directly so user-saved rhythms surface in search,
  // filters, region browsing, and the cards grid.
  const allPatterns = useMemo(() => {
    if (userPatterns.length === 0) return PATTERNS;
    return [...PATTERNS, ...userPatterns];
  }, [userPatterns]);

  // Reset to page 1 whenever the result set could change.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- legitimate sync of derived state to query/filter inputs.
    setPage(1);
  }, [query, filters, activePath]);

  // URL ↔ detailId sync. Opening / swapping / closing the modal
  // updates ?detail=<id> via replaceState; we don't push new history
  // entries because the modal is a transient view, not a navigation.
  // Popstate (browser back/forward) re-reads the URL and applies it.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const current = params.get('detail');
    if (detailId === current) return;
    if (detailId) params.set('detail', detailId);
    else params.delete('detail');
    const search = params.toString();
    const next = `${window.location.pathname}${search ? '?' + search : ''}${window.location.hash}`;
    window.history.replaceState(null, '', next);
  }, [detailId]);

  useEffect(() => {
    const onPop = () => {
      setDetailId(readDetailParam());
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const searchRef = useRef<HTMLInputElement | null>(null);
  const resultsRef = useRef<HTMLDivElement | null>(null);

  // Stop preview engine when leaving the Library
  useEffect(() => {
    return () => { engine.stop(); };
  }, [engine]);

  // Animate BeatDots & track matrix only while preview is playing.
  useEffect(() => {
    if (!previewPlaying) return;
    let raf = 0;
    const tick = () => {
      setPreviewStep(engine.audibleStep());
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [engine, previewPlaying]);

  // Keyboard — `/` focuses search
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '/') {
        const t = e.target as HTMLElement | null;
        if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Fuse index — rebuilt when the user-pattern list changes so
  // newly saved patterns are searchable without a page reload.
  const fuse = useMemo(() => {
    const searchable = allPatterns.map((p) => ({
      p,
      name: normalize(p.name),
      origin: normalize(p.origin),
      tradition: normalize(p.tradition),
      story: normalize(p.story ?? ''),
      tags: p.tags.map(normalize).join(' '),
      instruments: (p.instruments ?? []).map(normalize).join(' '),
    }));
    return new Fuse(searchable, {
      keys: ['name', 'origin', 'tradition', 'story', 'tags', 'instruments'],
      threshold: 0.35,
      ignoreLocation: true,
    });
  }, [allPatterns]);

  // Facet option lists — derived from the combined corpus so user
  // patterns' regions / genres / kits surface in the filter chips.
  const allMeters = useMemo(
    () => sortMetersNumerically(Array.from(new Set(allPatterns.map((p) => p.timeSig)))),
    [allPatterns],
  );
  const allGenres = useMemo<Genre[]>(
    () => Array.from(new Set(allPatterns.map((p) => p.genre))).sort() as Genre[],
    [allPatterns],
  );
  const { allKits, kitCounts } = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const p of allPatterns) counts[p.defaultKit] = (counts[p.defaultKit] ?? 0) + 1;
    return {
      allKits: Object.keys(counts) as KitId[],
      kitCounts: counts,
    };
  }, [allPatterns]);

  const activeFilterCount = useMemo(() => countActiveFilters(filters), [filters]);

  // Apply filters + search to compute the results set.
  const searched = useMemo<Pattern[]>(() => {
    const q = normalize(query.trim());
    if (!q) return allPatterns;
    return fuse.search(q).map((r) => r.item.p);
  }, [query, fuse, allPatterns]);

  const filtered = useMemo<Pattern[]>(() => {
    // When a starter path is active, it's the dominant filter — everything
    // else (search/region/meter/...) is ignored so the path's sequence is
    // visible in its intended order.
    if (activePath) {
      const known = new Map(allPatterns.map((p) => [p.id, p] as const));
      return activePath.patternIds
        .map((id) => known.get(id))
        .filter((p): p is Pattern => !!p);
    }
    const base = applyFilters(searched, filters);
    if (sortBy === 'default') return base;
    const copy = [...base];
    if (sortBy === 'name') {
      copy.sort((a, b) => a.name.localeCompare(b.name));
    } else if (sortBy === 'tempo-asc' || sortBy === 'tempo-desc') {
      const dir = sortBy === 'tempo-asc' ? 1 : -1;
      copy.sort((a, b) => {
        const ta = naturalTempo(a.bpm.default, a.stepUnit, a.timeSig).value;
        const tb = naturalTempo(b.bpm.default, b.stepUnit, b.timeSig).value;
        return (ta - tb) * dir;
      });
    } else if (sortBy === 'difficulty') {
      copy.sort((a, b) => DIFF_ORDER[a.difficulty] - DIFF_ORDER[b.difficulty]);
    }
    return copy;
  }, [searched, filters, activePath, allPatterns, sortBy]);

  const scrollToResults = useCallback(() => {
    requestAnimationFrame(() => {
      resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }, []);

  const onPickRegion = useCallback((id: RegionId) => {
    setActivePath(null);
    setDiscoveryTab('browse');
    setFilters((prev) => ({
      ...prev,
      regions: prev.regions.includes(id) && prev.regions.length === 1 ? [] : [id],
    }));
    scrollToResults();
  }, [scrollToResults]);

  const onPickPath = useCallback((path: StarterPath) => {
    const known = new Set(allPatterns.map((p) => p.id));
    const valid = path.patternIds.filter((id) => known.has(id));
    if (valid.length === 0) return;
    // Open the path's filtered view INSIDE the Library, don't jump to Practice.
    // User reads the context, then clicks a specific pattern card (or the
    // "Start from first" action) when ready to play.
    setDiscoveryTab('browse');
    setActivePath(path);
    setQuery('');
    setFilters(DEFAULT_FILTERS);
    setRegionPreview(null);
    scrollToResults();
  }, [allPatterns, scrollToResults]);

  const clearActivePath = useCallback(() => setActivePath(null), []);

  const startPathFromFirst = useCallback(() => {
    if (!activePath) return;
    const known = new Set(allPatterns.map((p) => p.id));
    const valid = activePath.patternIds.filter((id) => known.has(id));
    if (valid.length === 0) return;
    const next = { ...pathProgress, [activePath.id]: 0 };
    setPathProgress(next);
    writePathProgress(next);
    onLoadInPractice(valid[0]);
  }, [activePath, allPatterns, pathProgress, onLoadInPractice]);

  const surprise = useCallback(() => {
    const pool = filtered.length > 0 ? filtered : allPatterns;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    onLoadInPractice(pick.id);
  }, [filtered, allPatterns, onLoadInPractice]);

  const onToggleStar = useCallback((id: string) => {
    setHighlights(toggleHighlight(id));
  }, []);

  const findPattern = useCallback((id: string | null): Pattern | null => {
    if (!id) return null;
    return allPatterns.find((p) => p.id === id) ?? patternById(id) ?? null;
  }, [allPatterns]);

  const stopAudition = useCallback(() => {
    engine.stop();
    setPreviewPlaying(false);
    setPreviewStep(-1);
  }, [engine]);

  const startAudition = useCallback(async (p: Pattern, opts?: { scale?: 0.5 | 0.75 | 1; kit?: KitId | null }) => {
    const scale = opts?.scale ?? previewScale;
    const kit = (opts?.kit !== undefined ? opts.kit : kitOverride) ?? p.defaultKit;
    const tempo = naturalTempo(p.bpm.default, p.stepUnit, p.timeSig);
    await engine.ensureCtx();
    engine.stop();
    engine.setKit(kit);
    engine.loadPattern(p);
    engine.setNaturalBpm(Math.max(30, Math.round(tempo.value * scale)), tempo.denom);
    engine.setSwing(p.swingable && p.swingDefault ? p.swingDefault : 0.5);
    engine.start(0);
    setPreviewId(p.id);
    setPreviewPlaying(true);
  }, [engine, previewScale, kitOverride]);

  const toggleAudition = useCallback((p: Pattern) => {
    if (previewPlaying && previewId === p.id) {
      stopAudition();
    } else {
      void startAudition(p);
    }
  }, [previewPlaying, previewId, stopAudition, startAudition]);

  const handleScaleChange = useCallback((nextScale: 0.5 | 0.75 | 1) => {
    setPreviewScale(nextScale);
    if (previewPlaying && previewId) {
      const p = findPattern(previewId);
      if (p) {
        const tempo = naturalTempo(p.bpm.default, p.stepUnit, p.timeSig);
        engine.setNaturalBpm(Math.max(30, Math.round(tempo.value * nextScale)), tempo.denom);
      }
    }
  }, [engine, previewPlaying, previewId, findPattern]);

  const handleKitChange = useCallback((next: KitId | 'auto') => {
    const nextOverride = next === 'auto' ? null : next;
    setKitOverride(nextOverride);
    if (previewPlaying && previewId) {
      const p = findPattern(previewId);
      if (p) engine.setKit(nextOverride ?? p.defaultKit);
    }
  }, [engine, previewPlaying, previewId, findPattern]);

  // Stabilized click handler — opens docked Inspector and, if already
  // auditioning another rhythm, seamlessly switches audio to the clicked card.
  const openDetail = useCallback((id: string) => {
    setDetailId(id);
    if (previewPlaying && previewId !== id) {
      const p = findPattern(id);
      if (p) void startAudition(p);
    }
  }, [previewPlaying, previewId, findPattern, startAudition]);

  const detailPattern = findPattern(detailId);
  const previewPattern = findPattern(previewId);
  const activeNavId = detailId ?? previewId;
  const navIndex = useMemo(
    () => (activeNavId ? filtered.findIndex((p) => p.id === activeNavId) : -1),
    [filtered, activeNavId],
  );

  const stepFiltered = useCallback((delta: -1 | 1) => {
    if (filtered.length === 0) return;
    const cur = navIndex >= 0 ? navIndex : 0;
    const nextIdx = (cur + delta + filtered.length) % filtered.length;
    const nextPat = filtered[nextIdx];
    if (!nextPat) return;
    if (detailId) setDetailId(nextPat.id);
    setPreviewId(nextPat.id);
    if (previewPlaying) void startAudition(nextPat);
  }, [filtered, navIndex, detailId, previewPlaying, startAudition]);

  // Spacebar toggles preview on the active rhythm (dock or inspector).
  useEffect(() => {
    const onSpace = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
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
      const target = previewPattern ?? detailPattern;
      if (!target) return;
      e.preventDefault();
      toggleAudition(target);
    };
    window.addEventListener('keydown', onSpace);
    return () => window.removeEventListener('keydown', onSpace);
  }, [previewPattern, detailPattern, toggleAudition]);

  const loadInPracticeClean = useCallback((id: string) => {
    stopAudition();
    setDetailId(null);
    onLoadInPractice(id);
  }, [stopAudition, onLoadInPractice]);

  const openInStudioClean = useMemo(() => {
    if (!onOpenInStudio) return undefined;
    return (p: Pattern) => {
      stopAudition();
      setDetailId(null);
      onOpenInStudio(p);
    };
  }, [stopAudition, onOpenInStudio]);

  const dockPattern = previewPattern;

  return (
    <main className={`bf-lib-page ${dockPattern ? 'has-dock' : ''}`}>
      <header className="bf-lib-hero">
        <div>
          <h1 className="bf-lib-title">{t('library.title')}</h1>
          <p className="bf-lib-sub">
            {t('library.subtitle_base', { count: PATTERNS.length })}
            {userPatterns.length > 0 && t('library.subtitle_with_user', { n: userPatterns.length })}
            {t('library.subtitle_tail')}
          </p>
          <div className="bf-lib-hero-actions">
            <div className="bf-lib-tabs" role="tablist" aria-label="Discovery views">
              <button
                type="button"
                role="tab"
                aria-selected={discoveryTab === 'browse'}
                className={`bf-lib-tab ${discoveryTab === 'browse' ? 'on' : ''}`}
                onClick={() => setDiscoveryTab('browse')}
              >
                Browse <span className="bf-lib-tab-n">{allPatterns.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={discoveryTab === 'atlas'}
                className={`bf-lib-tab ${discoveryTab === 'atlas' ? 'on' : ''}`}
                onClick={() => setDiscoveryTab('atlas')}
              >
                World Atlas <span className="bf-lib-tab-n">{REGIONS.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={discoveryTab === 'paths'}
                className={`bf-lib-tab ${discoveryTab === 'paths' ? 'on' : ''}`}
                onClick={() => setDiscoveryTab('paths')}
              >
                Starter Paths <span className="bf-lib-tab-n">{STARTER_PATHS.length}</span>
              </button>
            </div>
            <button className="bf-chip on" onClick={surprise} type="button">
              {t('library.surprise')}
            </button>
          </div>
        </div>
      </header>

      {/* Zone 2 — Highlights */}
      {highlights.length > 0 && (
        <section className="bf-lib-zone">
          <div className="bf-strip">
            <div className="bf-strip-label">{t('library.highlights')}</div>
            <div className="bf-strip-chips">
              {highlights.map((id) => {
                const p = findPattern(id);
                if (!p) return null;
                return (
                  <button
                    key={id}
                    className="bf-strip-chip"
                    onClick={() => setDetailId(id)}
                    type="button"
                  >
                    {p.name}
                  </button>
                );
              })}
            </div>
          </div>
        </section>
      )}

      {/* Zone 3 — Recent */}
      {recent.length >= 2 && (
        <section className="bf-lib-zone">
          <div className="bf-strip">
            <div className="bf-strip-label">{t('library.recent')}</div>
            <div className="bf-strip-chips">
              {recent.slice(0, 10).map((id) => {
                const p = findPattern(id);
                if (!p) return null;
                return (
                  <button
                    key={id}
                    className="bf-strip-chip muted"
                    onClick={() => setDetailId(id)}
                    type="button"
                  >
                    {p.name}
                  </button>
                );
              })}
            </div>
          </div>
        </section>
      )}

      <div className={`bf-lib-workspace ${detailPattern ? 'has-inspector' : ''}`}>
        <div className="bf-lib-main-col">
      {discoveryTab === 'atlas' && (
        <section className="bf-lib-zone">
          <div className="bf-zone-head">
            <h2 className="bf-zone-title">{t('library.world_map_title')}</h2>
            <span className="bf-zone-sub">{t('library.world_map_sub')}</span>
          </div>
          <WorldMap
            patterns={PATTERNS}
            previewId={regionPreview}
            setPreviewId={setRegionPreview}
            onPickRegion={onPickRegion}
          />
        </section>
      )}

      {discoveryTab === 'paths' && (
        <section className="bf-lib-zone">
          <div className="bf-zone-head">
            <h2 className="bf-zone-title">{t('library.starter_paths_title')}</h2>
            <span className="bf-zone-sub">{t('library.starter_paths_sub')}</span>
          </div>
          <StarterPaths
            patterns={PATTERNS}
            progress={pathProgress}
            onPickPath={onPickPath}
          />
        </section>
      )}

      {discoveryTab === 'browse' && (
        <>
          {/* Compact Search + Quick Facets + Collapsible Filter Drawer */}
          <section className="bf-lib-toolbar">
            <div className="bf-lib-search-row">
              <input
                ref={searchRef}
                className="bf-search-input"
                placeholder={t('library.search_placeholder')}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                type="search"
              />
              <select
                className="bf-lib-sort"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortMode)}
                aria-label="Sort rhythms"
              >
                <option value="default">Sort: Featured</option>
                <option value="name">Sort: A → Z</option>
                <option value="tempo-asc">Sort: Slow → Fast</option>
                <option value="tempo-desc">Sort: Fast → Slow</option>
                <option value="difficulty">Sort: Level</option>
              </select>
              <button
                type="button"
                className={`bf-lib-filter-btn ${filtersOpen || activeFilterCount > 0 ? 'on' : ''}`}
                onClick={() => setFiltersOpen((v) => !v)}
                aria-expanded={filtersOpen}
              >
                <span>Filters</span>
                {activeFilterCount > 0 && <span className="bf-lib-filter-badge">{activeFilterCount}</span>}
              </button>
            </div>

            <div className="bf-lib-quick-row">
              {userPatterns.length > 0 && (
                <button
                  type="button"
                  className={`bf-chip sm ${filters.source === 'local' ? 'on' : 'ghost'}`}
                  onClick={() => setFilters((f) => ({ ...f, source: f.source === 'local' ? 'all' : 'local' }))}
                >
                  My Patterns ({userPatterns.length})
                </button>
              )}
              <button
                type="button"
                className={`bf-chip sm ${filters.oddOnly ? 'on' : 'ghost'}`}
                onClick={() => setFilters((f) => ({ ...f, oddOnly: !f.oddOnly }))}
              >
                Odd meters
              </button>
              <button
                type="button"
                className={`bf-chip sm ${filters.polyOnly ? 'on' : 'ghost'}`}
                onClick={() => setFilters((f) => ({ ...f, polyOnly: !f.polyOnly }))}
              >
                Polyrhythm
              </button>
              <button
                type="button"
                className={`bf-chip sm ${filters.mnemonicsOnly ? 'on' : 'ghost'}`}
                onClick={() => setFilters((f) => ({ ...f, mnemonicsOnly: !f.mnemonicsOnly }))}
              >
                Spoken syllables
              </button>
              <button
                type="button"
                className={`bf-chip sm ${filters.difficulties?.includes('beginner') ? 'on' : 'ghost'}`}
                onClick={() => setFilters((f) => ({
                  ...f,
                  difficulties: f.difficulties?.includes('beginner')
                    ? f.difficulties.filter((d) => d !== 'beginner')
                    : [...(f.difficulties ?? []), 'beginner'],
                }))}
              >
                Beginner
              </button>
              {(activeFilterCount > 0 || query.trim() !== '') && (
                <button
                  type="button"
                  className="bf-lib-clear-all"
                  onClick={() => {
                    setFilters(DEFAULT_FILTERS);
                    setQuery('');
                    setRegionPreview(null);
                    setActivePath(null);
                  }}
                >
                  Clear all ×
                </button>
              )}
            </div>

            {filtersOpen && (
              <div className="bf-lib-filters-drawer">
                <Filters
                  filters={filters}
                  setFilters={setFilters}
                  allMeters={allMeters}
                  allGenres={allGenres}
                  allKits={allKits}
                  kitCounts={kitCounts}
                  localCount={userPatterns.length}
                />
              </div>
            )}

            {activeFilterCount > 0 && !filtersOpen && (
              <div className="bf-lib-active-pills" aria-label="Active filters">
                {filters.source !== 'all' && (
                  <button
                    type="button"
                    className="bf-active-pill"
                    onClick={() => setFilters((f) => ({ ...f, source: 'all' }))}
                  >
                    {filters.source === 'local' ? 'My Patterns' : 'Library only'} ×
                  </button>
                )}
                {filters.kits.map((k) => (
                  <button
                    key={`kit-${k}`}
                    type="button"
                    className="bf-active-pill"
                    onClick={() => setFilters((f) => ({ ...f, kits: f.kits.filter((x) => x !== k) }))}
                  >
                    Kit: {KIT_LABELS[k] ?? k} ×
                  </button>
                ))}
                {filters.regions.map((r) => (
                  <button
                    key={`reg-${r}`}
                    type="button"
                    className="bf-active-pill"
                    onClick={() => {
                      setFilters((f) => ({ ...f, regions: f.regions.filter((x) => x !== r) }));
                      if (regionPreview === r) setRegionPreview(null);
                    }}
                  >
                    {REGION_BY_ID[r] ? localizedRegion(REGION_BY_ID[r], lang).short : r} ×
                  </button>
                ))}
                {filters.meters.map((m) => (
                  <button
                    key={`m-${m}`}
                    type="button"
                    className="bf-active-pill"
                    onClick={() => setFilters((f) => ({ ...f, meters: f.meters.filter((x) => x !== m) }))}
                  >
                    {m} ×
                  </button>
                ))}
                {filters.genres.map((g) => (
                  <button
                    key={`g-${g}`}
                    type="button"
                    className="bf-active-pill"
                    onClick={() => setFilters((f) => ({ ...f, genres: f.genres.filter((x) => x !== g) }))}
                  >
                    {g} ×
                  </button>
                ))}
                {(filters.difficulties ?? []).map((d) => (
                  <button
                    key={`d-${d}`}
                    type="button"
                    className="bf-active-pill"
                    onClick={() => setFilters((f) => ({ ...f, difficulties: (f.difficulties ?? []).filter((x) => x !== d) }))}
                  >
                    {d} ×
                  </button>
                ))}
              </div>
            )}
          </section>

      {/* Results grid — moved up so patterns are visible on landing.
          Discovery widgets (map, paths, grouping) live below. */}
      <section className="bf-lib-zone" ref={resultsRef}>
        {activePath ? (
          <div className="bf-path-view">
            <button
              className="bf-path-close"
              onClick={clearActivePath}
              aria-label={t('library.path_close')}
              title={t('library.path_close')}
              type="button"
            >
              ×
            </button>
            <div className="bf-path-head">
              <div>
                <div className="bf-path-kicker">
                  <span className="bf-mini-label">{t('library.path_starter')}</span>
                </div>
                <h2 className="bf-path-title">{localizedPath(activePath, lang).title}</h2>
                <p className="bf-path-subtitle">{localizedPath(activePath, lang).subtitle}</p>
              </div>
              <button
                className="bf-chip on"
                onClick={startPathFromFirst}
                type="button"
                disabled={filtered.length === 0}
              >
                {t('library.path_start')}
              </button>
            </div>
            <p className="bf-path-context">{localizedPath(activePath, lang).context}</p>
            <div className="bf-zone-head">
              <h3 className="bf-zone-subtitle">
                {t(filtered.length === 1 ? 'library.path_count_one' : 'library.path_count_many', { n: filtered.length })}
              </h3>
            </div>
            {filtered.length === 0 ? (
              <div className="bf-lib-empty">
                {t('library.path_empty')}
              </div>
            ) : (
              <div className="bf-lib-full-grid">
                {filtered.map((p, i) => (
                  <div key={p.id} className="bf-path-card-wrap">
                    <span className="bf-path-step">{i + 1}</span>
                    <PatternCard
                      pattern={p}
                      starred={highlights.includes(p.id)}
                      isSelected={detailId === p.id}
                      isPlaying={previewPlaying && previewId === p.id}
                      currentStep={previewPlaying && previewId === p.id ? previewStep : -1}
                      onClick={openDetail}
                      onTogglePlay={toggleAudition}
                      onToggleStar={onToggleStar}
                      onPractice={loadInPracticeClean}
                      onStudio={openInStudioClean}
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <>
            {(() => {
              const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
              const safePage = Math.min(page, totalPages);
              const start = (safePage - 1) * PAGE_SIZE;
              const end = Math.min(start + PAGE_SIZE, filtered.length);
              const pageItems = filtered.slice(start, end);
              const goPage = (next: number) => {
                setPage(Math.max(1, Math.min(totalPages, next)));
                requestAnimationFrame(() => {
                  resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                });
              };

              const regionIntro = regionPreview ? REGION_BY_ID[regionPreview] : null;
              const regionIntroLoc = regionIntro ? localizedRegion(regionIntro, lang) : null;

              return (
                <>
                  {regionIntro && regionIntroLoc && (
                    <aside
                      className="bf-region-intro-card"
                      style={{ borderColor: regionIntro.color }}
                      aria-live="polite"
                    >
                      <div className="bf-region-intro-head">
                        <h3
                          className="bf-region-intro-title"
                          style={{ color: regionIntro.color }}
                        >
                          {regionIntroLoc.label}
                        </h3>
                        <button
                          className="bf-region-intro-close"
                          onClick={() => {
                            setRegionPreview(null);
                            setFilters((prev) => ({ ...prev, regions: [] }));
                          }}
                          aria-label={t('library.region_dismiss')}
                          type="button"
                        >
                          ×
                        </button>
                      </div>
                      <p className="bf-region-intro-body">{regionIntroLoc.intro}</p>
                      {(regionIntro.keyRhythms?.length || regionIntro.instruments?.length) && (
                        <dl className="bf-region-intro-meta">
                          {regionIntro.keyRhythms && regionIntro.keyRhythms.length > 0 && (
                            <div className="bf-region-intro-row">
                              <dt>signature rhythms</dt>
                              <dd>{regionIntro.keyRhythms.join(' · ')}</dd>
                            </div>
                          )}
                          {regionIntro.instruments && regionIntro.instruments.length > 0 && (
                            <div className="bf-region-intro-row">
                              <dt>characteristic instruments</dt>
                              <dd>{regionIntro.instruments.join(' · ')}</dd>
                            </div>
                          )}
                        </dl>
                      )}
                    </aside>
                  )}
                  <div className="bf-zone-head">
                    <h2 className="bf-zone-title">{t('library.results_title')}</h2>
                    <span className="bf-zone-sub">
                      {filtered.length === 0
                        ? t('library.results_count_zero', { total: allPatterns.length })
                        : t('library.results_count_some', { start: start + 1, end, total: filtered.length })}
                    </span>
                  </div>
                  {filtered.length === 0 ? (
                    <div className="bf-lib-empty">
                      {t('library.no_results')} <button className="bf-linkbtn" onClick={() => { setFilters(DEFAULT_FILTERS); setQuery(''); setRegionPreview(null); }} type="button">{t('library.reset')}</button>
                    </div>
                  ) : (
                    <>
                      <div className="bf-lib-full-grid">
                        {pageItems.map((p) => (
                          <PatternCard
                            key={p.id}
                            pattern={p}
                            starred={highlights.includes(p.id)}
                            isSelected={detailId === p.id}
                            isPlaying={previewPlaying && previewId === p.id}
                            currentStep={previewPlaying && previewId === p.id ? previewStep : -1}
                            onClick={openDetail}
                            onTogglePlay={toggleAudition}
                            onToggleStar={onToggleStar}
                            onPractice={loadInPracticeClean}
                            onStudio={openInStudioClean}
                          />
                        ))}
                      </div>
                      {totalPages > 1 && (
                        <nav className="bf-pagination" aria-label="Results pagination">
                          <button
                            className="bf-page-btn"
                            onClick={() => goPage(safePage - 1)}
                            disabled={safePage === 1}
                            type="button"
                            aria-label={t('library.page_prev')}
                          >
                            {t('library.pagination_prev')}
                          </button>
                          <span className="bf-page-info">
                            {t('library.pagination_info', { page: safePage, total: totalPages })}
                          </span>
                          <button
                            className="bf-page-btn"
                            onClick={() => goPage(safePage + 1)}
                            disabled={safePage === totalPages}
                            type="button"
                            aria-label={t('library.page_next')}
                          >
                            {t('library.pagination_next')}
                          </button>
                        </nav>
                      )}
                    </>
                  )}
                </>
              );
            })()}
          </>
        )}
      </section>

        </>
      )}
        </div>

      {detailPattern && (
        <PatternDetail
          key={detailPattern.id}
          pattern={detailPattern}
          starred={highlights.includes(detailPattern.id)}
          onToggleStar={onToggleStar}
          isPlaying={previewPlaying && previewId === detailPattern.id}
          previewStep={previewPlaying && previewId === detailPattern.id ? previewStep : -1}
          previewScale={previewScale}
          previewKit={kitOverride ?? detailPattern.defaultKit}
          kitLocked={kitOverride !== null}
          onTogglePlay={toggleAudition}
          onChangeScale={handleScaleChange}
          onChangeKit={handleKitChange}
          onPrev={filtered.length > 1 ? () => stepFiltered(-1) : undefined}
          onNext={filtered.length > 1 ? () => stepFiltered(1) : undefined}
          navIndex={navIndex}
          navTotal={filtered.length}
          onClose={() => setDetailId(null)}
          onOpenPattern={openDetail}
          onLoadInPractice={loadInPracticeClean}
          onOpenInStudio={openInStudioClean}
        />
      )}
      </div>

      {/* Persistent Bottom Audition Dock — stays accessible while scrolling
          and stepping through rhythms without any modal popup. */}
      {dockPattern && (
        <div className="bf-audition-dock" role="region" aria-label="Rhythm audition player">
          <div className="bf-dock-transport">
            <button
              type="button"
              className="bf-dock-step"
              onClick={() => stepFiltered(-1)}
              disabled={filtered.length < 2}
              title="Previous rhythm (←)"
              aria-label="Previous rhythm"
            >
              ‹
            </button>
            <button
              type="button"
              className={`bf-dock-play ${previewPlaying ? 'on' : ''}`}
              onClick={() => toggleAudition(dockPattern)}
              title={previewPlaying ? 'Stop preview (Space)' : 'Play preview (Space)'}
              aria-label={previewPlaying ? 'Stop preview' : 'Play preview'}
            >
              {previewPlaying ? '■' : '▶'}
            </button>
            <button
              type="button"
              className="bf-dock-step"
              onClick={() => stepFiltered(1)}
              disabled={filtered.length < 2}
              title="Next rhythm (→)"
              aria-label="Next rhythm"
            >
              ›
            </button>
          </div>

          <button
            type="button"
            className="bf-dock-info"
            onClick={() => setDetailId(dockPattern.id)}
            title="Open full details in side inspector"
          >
            <span className="bf-dock-name">{dockPattern.name}</span>
            <span className="bf-dock-sub">
              {dockPattern.timeSig} · {dockPattern.grouping.join('+')} · {isSavedUserPattern(dockPattern) ? 'My Pattern' : dockPattern.origin}
            </span>
          </button>

          <div className="bf-dock-dots">
            <BeatDots
              grouping={dockPattern.grouping}
              currentStep={previewPlaying ? previewStep : -1}
              size={10}
            />
          </div>

          <div className="bf-dock-controls">
            <div className="bf-detail-speed" role="group" aria-label="Preview speed">
              {([0.5, 0.75, 1] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  className={`bf-bpm-scale-chip ${previewScale === s ? 'on' : ''}`}
                  onClick={() => handleScaleChange(s)}
                >
                  {Math.round(s * 100)}%
                </button>
              ))}
            </div>
            <select
              className="bf-detail-kit-select"
              value={kitOverride ?? 'auto'}
              onChange={(e) => handleKitChange(e.target.value as KitId | 'auto')}
              aria-label="Audition kit"
              title="Auto uses each rhythm's native kit; choose a kit to lock it across previews"
            >
              <option value="auto">Auto ({KIT_LABELS[dockPattern.defaultKit] ?? dockPattern.defaultKit})</option>
              {KIT_GROUPS.map((g) => (
                <optgroup key={g.label} label={g.label}>
                  {g.kits.map((k) => (
                    <option key={k} value={k}>
                      {KIT_LABELS[k]}{k === dockPattern.defaultKit ? ' ★' : ''}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>

          <div className="bf-dock-actions">
            <button
              type="button"
              className="bf-tile-act primary"
              onClick={() => loadInPracticeClean(dockPattern.id)}
            >
              Practice →
            </button>
            {openInStudioClean && (
              <button
                type="button"
                className="bf-tile-act"
                onClick={() => openInStudioClean(dockPattern)}
              >
                Studio →
              </button>
            )}
            <button
              type="button"
              className="bf-dock-close"
              onClick={() => { stopAudition(); setPreviewId(null); }}
              title="Dismiss audition bar"
              aria-label="Dismiss audition bar"
            >
              ×
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
