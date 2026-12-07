import { useState } from 'react';
import { useT } from '../../i18n';
import { KIT_GROUPS, KIT_LABELS, KIT_TITLES, type KitId } from '../../patterns/types';
import type { SoundKit } from '../../patterns/types-sound';

interface Props {
  activeKit: KitId;
  onSelect: (kit: KitId) => void;
  /** When set, shows a small "reset to default" chip in the panel head. */
  resetTo?: KitId | null;
  onReset?: () => void;
  /** User-saved ensembles (Studio's "Save ensemble"). Shown as a
   *  second row below the preset kits. Clicking one applies its
   *  channels via onSelectSaved. */
  savedEnsembles?: readonly SoundKit[];
  /** Currently-applied saved ensemble id, used to mark the row. */
  activeSavedId?: string | null;
  onSelectSaved?: (kit: SoundKit) => void;
}

const SHORT_GROUP_LABEL: Record<string, string> = {
  Classic: 'Classic',
  Synth: 'Synth',
  'Real Samples': 'Real',
  'World Synth': 'World',
};

function groupIndexForKit(kit: KitId): number {
  const idx = KIT_GROUPS.findIndex((g) => g.kits.includes(kit));
  return idx >= 0 ? idx : 0;
}

export function KitPanel({
  activeKit, onSelect, resetTo, onReset,
  savedEnsembles, activeSavedId, onSelectSaved,
}: Props) {
  const t = useT();
  const hasSaved = (savedEnsembles?.length ?? 0) > 0;
  // Track user's chosen category tab; default to the active kit's category.
  const [groupIdx, setGroupIdx] = useState<number>(() => groupIndexForKit(activeKit));
  const activeGroup = KIT_GROUPS[groupIdx] ?? KIT_GROUPS[0];

  return (
    <div className="bf-panel">
      <div className="bf-panel-head">
        <span>{t('kit.title')}</span>
        <span className="bf-kit-active-pill">{activeSavedId ? 'Custom' : KIT_LABELS[activeKit]}</span>
        {resetTo && onReset && (
          <button
            className="bf-kit-reset"
            onClick={() => {
              onReset();
              setGroupIdx(groupIndexForKit(resetTo));
            }}
            title={t('kit.reset_title', { name: KIT_LABELS[resetTo] })}
            type="button"
          >
            {t('kit.reset_button', { name: KIT_LABELS[resetTo] })}
          </button>
        )}
      </div>

      <div className="bf-kit-tabs" role="tablist" aria-label="Kit category">
        {KIT_GROUPS.map((g, i) => {
          const containsActive = !activeSavedId && g.kits.includes(activeKit);
          return (
            <button
              key={g.label}
              type="button"
              role="tab"
              aria-selected={groupIdx === i}
              className={`bf-kit-tab ${groupIdx === i ? 'on' : ''} ${containsActive ? 'has-active' : ''}`}
              onClick={() => setGroupIdx(i)}
            >
              {SHORT_GROUP_LABEL[g.label] ?? g.label}
            </button>
          );
        })}
      </div>

      <div className="bf-kit-grid">
        {activeGroup.kits.map((k) => (
          <button
            key={k}
            className={`bf-kit-btn ${activeKit === k && !activeSavedId ? 'on' : ''}`}
            onClick={() => onSelect(k)}
            title={KIT_TITLES[k]}
            type="button"
          >
            {KIT_LABELS[k]}
          </button>
        ))}
      </div>

      {hasSaved && onSelectSaved && (
        <>
          <div className="bf-kit-saved-label">{t('kit.your_ensembles')}</div>
          <div className="bf-kit-grid">
            {savedEnsembles!.map((kit) => (
              <button
                key={kit.id}
                className={`bf-kit-btn bf-kit-btn-saved ${activeSavedId === kit.id ? 'on' : ''}`}
                onClick={() => onSelectSaved(kit)}
                title={kit.channels.map((c) => c.label).join(', ')}
                type="button"
              >
                {kit.name}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
