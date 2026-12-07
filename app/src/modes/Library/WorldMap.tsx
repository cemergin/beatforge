import { useMemo, useState } from 'react';
import type { Pattern, RegionId } from '../../patterns/types';
import { useLang } from '../../i18n';
import { REGIONS, REGION_BY_ID, localizedRegion } from './regions';

interface Props {
  patterns: Pattern[];
  previewId: RegionId | null;
  setPreviewId: (id: RegionId | null) => void;
  onPickRegion: (id: RegionId) => void;
  compact?: boolean;
}

/** Equirectangular-inspired coordinates on the 1000×500 editorial SVG canvas. */
const GEO_POS: Partial<Record<RegionId, [number, number]>> = {
  'celtic-europe':          [462, 138],
  'iberia-flamenco':        [468, 184],
  'balkans':                [544, 174],
  'turkey-ottoman':         [582, 188],
  'caucasus-mediterranean': [606, 170],
  'arabic-swana':           [592, 232],
  'persia':                 [636, 206],
  'india':                  [706, 246],
  'central-asian-pacific':  [690, 168],
  'east-asia':              [810, 194],
  'gamelan-southeast-asia': [794, 316],
  'west-africa':            [486, 286],
  'north-east-african':     [562, 272],
  'modern-african':         [542, 344],
  'cuba-afrocaribbean':     [258, 246],
  'caribbean':              [288, 258],
  'andean-south-america':   [276, 356],
  'brazil':                 [344, 342],
};

const GLOBAL_DIGITAL_IDS: readonly RegionId[] = [
  'electronic-western',
  'global-electronic',
  'underground-electronic',
  'internet-born',
  'exercise',
];

interface DiasporaArc {
  from: RegionId;
  to: RegionId;
  label: string;
  bend: number;
}

const DIASPORA_ARCS: readonly DiasporaArc[] = [
  { from: 'west-africa', to: 'cuba-afrocaribbean', label: '12/8 bell & batá → clave & rumba', bend: -42 },
  { from: 'west-africa', to: 'brazil',             label: 'Yoruba & Bantu → samba & candomblé', bend: 36 },
  { from: 'west-africa', to: 'andean-south-america', label: 'Angolan londu → Afro-Peruvian festejo & landó', bend: 54 },
  { from: 'andean-south-america', to: 'iberia-flamenco', label: 'Peruvian cajón → modern flamenco (1977)', bend: -32 },
  { from: 'turkey-ottoman', to: 'balkans',         label: 'Aksak unequal cells (2+3)', bend: -18 },
  { from: 'turkey-ottoman', to: 'arabic-swana',    label: 'Usul & iqa’at cycles', bend: 20 },
  { from: 'arabic-swana', to: 'iberia-flamenco',   label: 'Al-Andalus → flamenco compás', bend: -28 },
  { from: 'persia', to: 'india',                   label: 'Court percussion & cyclic tāla exchange', bend: -16 },
];

function arcPath(a: [number, number], b: [number, number], bend: number): string {
  const mx = (a[0] + b[0]) / 2;
  const my = (a[1] + b[1]) / 2 + bend;
  return `M ${a[0]} ${a[1]} Q ${mx} ${my} ${b[0]} ${b[1]}`;
}

/** Simplified editorial world landmass silhouettes (1000×500, zero network tiles). */
const LAND_PATHS: readonly string[] = [
  // North America
  'M 90 120 L 145 88 L 225 82 L 295 108 L 315 148 L 282 178 L 258 214 L 222 238 L 210 256 L 194 242 L 182 212 L 154 196 L 130 162 Z',
  // Greenland
  'M 326 48 L 392 42 L 408 82 L 368 106 L 332 90 Z',
  // South America
  'M 252 276 L 312 278 L 368 318 L 366 364 L 328 418 L 292 464 L 274 454 L 266 392 L 246 336 Z',
  // Europe (incl. Iberia, UK, Scandinavia)
  'M 454 186 L 456 156 L 478 134 L 512 104 L 552 94 L 574 120 L 584 156 L 554 182 L 516 184 L 484 194 Z',
  // UK / Ireland
  'M 448 124 L 468 122 L 472 146 L 452 148 Z',
  // Africa
  'M 456 210 L 516 202 L 566 218 L 598 258 L 590 318 L 556 398 L 520 416 L 494 374 L 488 318 L 452 292 L 444 246 Z',
  // Madagascar
  'M 596 346 L 610 344 L 606 382 L 592 380 Z',
  // Asia + Middle East + India + SE Asia
  'M 578 148 L 628 102 L 728 88 L 836 102 L 882 138 L 856 184 L 826 226 L 788 264 L 760 256 L 732 238 L 710 278 L 682 252 L 664 218 L 630 228 L 596 248 L 574 216 Z',
  // Japan
  'M 848 172 L 866 168 L 862 204 L 844 212 Z',
  // Maritime SE Asia (Sumatra / Java / Borneo / Philippines)
  'M 758 294 L 792 316 L 824 322 L 822 332 L 778 326 L 752 304 Z',
  'M 796 278 L 824 276 L 826 302 L 796 304 Z',
  // Australia & New Zealand
  'M 796 364 L 868 356 L 900 392 L 886 434 L 826 432 L 794 402 Z',
  'M 918 424 L 936 418 L 930 448 L 912 446 Z',
];

export function WorldMap({ patterns, previewId, setPreviewId, onPickRegion, compact }: Props) {
  const { lang } = useLang();
  const [hoveredId, setHoveredId] = useState<RegionId | null>(null);

  const counts = useMemo(() => patterns.reduce<Record<string, number>>((acc, p) => {
    acc[p.region] = (acc[p.region] ?? 0) + 1;
    return acc;
  }, {}), [patterns]);

  const activeId = hoveredId ?? previewId ?? 'west-africa';
  const activeMeta = REGION_BY_ID[activeId];
  const activeLoc = activeMeta ? localizedRegion(activeMeta, lang) : null;
  const activeArcs = useMemo(
    () => DIASPORA_ARCS.filter((a) => a.from === activeId || a.to === activeId),
    [activeId],
  );

  const handlePick = (id: RegionId) => {
    setPreviewId(id);
    onPickRegion(id);
  };

  const geoRegions = useMemo(
    () => REGIONS.filter((r) => GEO_POS[r.id] !== undefined),
    [],
  );
  const globalRegions = useMemo(
    () => GLOBAL_DIGITAL_IDS.map((id) => REGION_BY_ID[id]).filter(Boolean),
    [],
  );

  return (
    <div className={`bf-worldmap-wrap ${compact ? 'is-compact' : ''}`}>
      <div className="bf-atlas-stage">
        <svg
          className="bf-atlas-svg"
          viewBox="0 0 1000 500"
          role="img"
          aria-label="Interactive World Rhythm Atlas"
        >
          {/* Subtle latitude / longitude graticule */}
          <g className="bf-atlas-grid" aria-hidden="true">
            {[125, 250, 375].map((y) => (
              <line key={`lat-${y}`} x1={20} y1={y} x2={980} y2={y} />
            ))}
            {[200, 400, 600, 800].map((x) => (
              <line key={`lon-${x}`} x1={x} y1={20} x2={x} y2={480} />
            ))}
          </g>

          {/* Editorial continent silhouettes */}
          <g className="bf-atlas-land" aria-hidden="true">
            {LAND_PATHS.map((d, i) => (
              <path key={i} d={d} />
            ))}
          </g>

          {/* Rhythmic diaspora & lineage arcs */}
          <g className="bf-atlas-arcs" aria-hidden="true">
            {DIASPORA_ARCS.map((arc, i) => {
              const a = GEO_POS[arc.from];
              const b = GEO_POS[arc.to];
              if (!a || !b) return null;
              const lit = arc.from === activeId || arc.to === activeId;
              return (
                <path
                  key={i}
                  d={arcPath(a, b, arc.bend)}
                  className={`bf-atlas-arc ${lit ? 'is-lit' : ''}`}
                />
              );
            })}
          </g>

          {/* Interactive region pins */}
          <g className="bf-atlas-pins">
            {geoRegions.map((r) => {
              const pos = GEO_POS[r.id];
              if (!pos) return null;
              const count = counts[r.id] ?? 0;
              const isSelected = activeId === r.id;
              const radius = Math.max(7, Math.min(15, 5.5 + Math.sqrt(count) * 1.4));
              const labels = localizedRegion(r, lang);
              return (
                <g
                  key={r.id}
                  className={`bf-atlas-pin ${isSelected ? 'is-active' : ''}`}
                  transform={`translate(${pos[0]}, ${pos[1]})`}
                  role="button"
                  tabIndex={0}
                  aria-label={`${labels.label}: ${count} patterns`}
                  onMouseEnter={() => setHoveredId(r.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  onFocus={() => setHoveredId(r.id)}
                  onClick={() => handlePick(r.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handlePick(r.id);
                    }
                  }}
                >
                  <circle
                    className="bf-atlas-pin-halo"
                    r={radius + (isSelected ? 7 : 4)}
                    fill={r.color}
                  />
                  <circle
                    className="bf-atlas-pin-dot"
                    r={radius}
                    fill={r.color}
                  />
                  <text className="bf-atlas-pin-count" y={3.5} textAnchor="middle">
                    {count}
                  </text>
                  <text className="bf-atlas-pin-label" y={radius + 14} textAnchor="middle">
                    {labels.short}
                  </text>
                </g>
              );
            })}
          </g>
        </svg>

        {/* Live Region Preview Drawer */}
        {activeMeta && activeLoc && (
          <div className="bf-atlas-preview" style={{ borderLeftColor: activeMeta.color }}>
            <div className="bf-atlas-preview-head">
              <div>
                <div className="bf-atlas-preview-title" style={{ color: activeMeta.color }}>
                  {activeLoc.label}
                </div>
                {activeMeta.instruments && activeMeta.instruments.length > 0 && (
                  <div className="bf-atlas-preview-ins">
                    {activeMeta.instruments.join(' · ')}
                  </div>
                )}
              </div>
              <button
                type="button"
                className="bf-chip on"
                onClick={() => handlePick(activeMeta.id)}
              >
                Explore {counts[activeMeta.id] ?? 0} rhythms →
              </button>
            </div>
            <p className="bf-atlas-preview-intro">{activeLoc.intro}</p>
            {activeArcs.length > 0 && (
              <div className="bf-atlas-connections">
                <span className="bf-atlas-conn-kicker">Rhythmic links:</span>
                {activeArcs.map((arc, i) => (
                  <span key={i} className="bf-atlas-conn-pill">{arc.label}</span>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Non-geographic Global & Electronic Lineages */}
      <div className="bf-atlas-global">
        <span className="bf-atlas-global-label">Global, Club & Study Lineages</span>
        <div className="bf-atlas-global-chips">
          {globalRegions.map((r) => {
            const count = counts[r.id] ?? 0;
            const labels = localizedRegion(r, lang);
            return (
              <button
                key={r.id}
                type="button"
                className={`bf-wm-blob ${activeId === r.id ? 'is-active' : ''}`}
                style={{
                  background: `color-mix(in oklab, ${r.color} 16%, var(--bg-2))`,
                  borderColor: r.color,
                }}
                onMouseEnter={() => setHoveredId(r.id)}
                onMouseLeave={() => setHoveredId(null)}
                onClick={() => handlePick(r.id)}
              >
                <span className="bf-wm-name" style={{ color: r.color }}>{labels.label}</span>
                <span className="bf-wm-count">{count}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
