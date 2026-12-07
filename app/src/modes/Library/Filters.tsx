import { KIT_GROUPS, KIT_LABELS, type Difficulty, type Genre, type KitId, type RegionId } from '../../patterns/types';
import { useT, useLang, type Key } from '../../i18n';
import { REGIONS, localizedRegion } from './regions';
import type { FilterState } from './filterState';

interface Props {
  filters: FilterState;
  setFilters: (f: FilterState) => void;
  allMeters: string[];
  allGenres: Genre[];
  allKits: KitId[];
  kitCounts?: Readonly<Record<string, number>>;
  /** Number of user-saved patterns. The 'local' source chip is
   *  hidden until at least one exists so first-time users don't
   *  see a chip pointing to nothing. */
  localCount?: number;
}

const DIFFICULTIES: readonly Difficulty[] = ['beginner', 'intermediate', 'advanced'];
const DIFFICULTY_LABELS: Record<Difficulty, string> = {
  beginner: 'Beginner',
  intermediate: 'Intermediate',
  advanced: 'Advanced',
};

function toggle<T>(arr: T[], v: T): T[] {
  return arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v];
}

export function Filters({
  filters, setFilters, allMeters, allGenres, allKits, kitCounts, localCount = 0,
}: Props) {
  const t = useT();
  const { lang } = useLang();
  const kitSet = new Set(allKits);
  // Order kits semantically by KIT_GROUPS (World Synth & Real Samples first,
  // then Classic & Synth) instead of raw alphabetical IDs.
  const orderedKits: KitId[] = [
    ...KIT_GROUPS.filter((g) => g.label === 'World Synth' || g.label === 'Real Samples').flatMap((g) => g.kits),
    ...KIT_GROUPS.filter((g) => g.label === 'Classic' || g.label === 'Synth').flatMap((g) => g.kits),
  ].filter((k) => kitSet.has(k));

  return (
    <div className="bf-lib-filters-block">
      {localCount > 0 && (
        <div className="bf-filter-row-wrap">
          <span className="bf-filter-label">{t('library.source_filter')}</span>
          <div className="bf-chip-row">
            <button
              className={`bf-chip sm ${filters.source === 'all' ? 'on' : 'ghost'}`}
              onClick={() => setFilters({ ...filters, source: 'all' })}
              type="button"
            >
              {t('library.source_all')}
            </button>
            <button
              className={`bf-chip sm ${filters.source === 'seed' ? 'on' : 'ghost'}`}
              onClick={() => setFilters({ ...filters, source: 'seed' })}
              type="button"
            >
              {t('library.source_seed')}
            </button>
            <button
              className={`bf-chip sm ${filters.source === 'local' ? 'on' : 'ghost'}`}
              onClick={() => setFilters({ ...filters, source: 'local' })}
              type="button"
            >
              {t('library.source_local', { n: localCount })}
            </button>
          </div>
        </div>
      )}
      <FilterRow
        label="Level"
        values={[...DIFFICULTIES]}
        selected={filters.difficulties ?? []}
        renderLabel={(v) => DIFFICULTY_LABELS[v as Difficulty]}
        onToggle={(v) => setFilters({ ...filters, difficulties: toggle(filters.difficulties ?? [], v as Difficulty) })}
        onClear={() => setFilters({ ...filters, difficulties: [] })}
      />
      <FilterRow
        label={t('library.ensemble_filter')}
        values={orderedKits}
        selected={filters.kits}
        renderLabel={(v) => {
          const base = KIT_LABELS[v as KitId] ?? v;
          const n = kitCounts?.[v];
          return n ? `${base} (${n})` : base;
        }}
        onToggle={(v) => setFilters({ ...filters, kits: toggle(filters.kits, v as KitId) })}
        onClear={() => setFilters({ ...filters, kits: [] })}
      />
      <FilterRow
        label={t('library.meter_filter')}
        values={allMeters}
        selected={filters.meters}
        onToggle={(v) => setFilters({ ...filters, meters: toggle(filters.meters, v) })}
        onClear={() => setFilters({ ...filters, meters: [] })}
      />
      <FilterRow
        label={t('library.genre_filter')}
        values={allGenres}
        selected={filters.genres}
        renderLabel={(v) => t(`genre.${v}` as Key)}
        onToggle={(v) => setFilters({ ...filters, genres: toggle(filters.genres, v as Genre) })}
        onClear={() => setFilters({ ...filters, genres: [] })}
      />
      <FilterRow
        label={t('library.region_filter')}
        values={REGIONS.map((r) => r.id)}
        selected={filters.regions}
        renderLabel={(v) => {
          const r = REGIONS.find((x) => x.id === v);
          return r ? localizedRegion(r, lang).short : v;
        }}
        onToggle={(v) => setFilters({ ...filters, regions: toggle(filters.regions, v as RegionId) })}
        onClear={() => setFilters({ ...filters, regions: [] })}
      />
    </div>
  );
}

interface RowProps<T extends string> {
  label: string;
  values: T[];
  selected: T[];
  onToggle: (v: T) => void;
  onClear: () => void;
  renderLabel?: (v: T) => string;
}

function FilterRow<T extends string>({
  label, values, selected, onToggle, onClear, renderLabel,
}: RowProps<T>) {
  const t = useT();
  return (
    <div className="bf-filter-row-wrap">
      <span className="bf-filter-label">{label}</span>
      <div className="bf-chip-row">
        <button
          className={`bf-chip sm ${selected.length === 0 ? 'on' : ''}`}
          onClick={onClear}
          type="button"
        >
          {t('library.filter_all')}
        </button>
        {values.map((v) => (
          <button
            key={v}
            className={`bf-chip sm ${selected.includes(v) ? 'on' : 'ghost'}`}
            onClick={() => onToggle(v)}
            type="button"
          >
            {renderLabel ? renderLabel(v) : v}
          </button>
        ))}
      </div>
    </div>
  );
}
