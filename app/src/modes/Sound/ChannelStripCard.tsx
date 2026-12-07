import { memo } from 'react';
import type { SoundStep } from '../../audio/runtime/sound-engine';
import {
  VOICE_MACHINES,
  type VoiceArchetypeId,
  MACHINE_CATEGORY,
  MACHINE_CATEGORY_LABEL,
  MACHINE_CATEGORY_ORDER,
} from '../../audio/machines/registry';
import type { Channel, ColorFx } from '../../patterns/types-sound';
import { Knob } from './Knob';
import { Disclosure } from '../../components/Disclosure';
import { GROUP_COLORS, groupIndexForStep } from '../../components/visual-helpers';
import { COLOR_FX_TYPES } from './studioHelpers';
import { SubdivisionsBadge } from './StudioControls';

export interface ChannelStripCardProps {
  index: number;
  channel: Channel;
  canRemove: boolean;
  row: SoundStep[];
  rowCursor: number;
  stepsPerBar: number;
  grouping: number[];
  onLabelChange: (index: number, label: string) => void;
  onRemove: (index: number) => void;
  onTrigger: (index: number) => void;
  onSubdivisionsChange: (index: number, n: number) => void;
  onSwapArchetype: (index: number, id: VoiceArchetypeId) => void;
  onApplyPreset: (index: number, preset: string) => void;
  onSetKnob: (index: number, knobId: string, val: number) => void;
  onSetDiscrete: (index: number, discreteId: string, val: string) => void;
  onSetColorFxType: (index: number, type: ColorFx['type']) => void;
  onSetColorFxParam: (index: number, key: string, val: number | string) => void;
  onSetMixer: (index: number, key: 'level' | 'pan' | 'reverbSend' | 'delaySend', val: number) => void;
}

export const ChannelStripCard = memo(function ChannelStripCard({
  index: i,
  channel: c,
  canRemove,
  row,
  rowCursor,
  stepsPerBar,
  grouping,
  onLabelChange,
  onRemove,
  onTrigger,
  onSubdivisionsChange,
  onSwapArchetype,
  onApplyPreset,
  onSetKnob,
  onSetDiscrete,
  onSetColorFxType,
  onSetColorFxParam,
  onSetMixer,
}: ChannelStripCardProps) {
  const archetypeId = c.machine.archetype as VoiceArchetypeId;
  const machine = VOICE_MACHINES[archetypeId];
  const cfgValues = c.machine as unknown as Record<string, number | string>;
  const ringSteps = row.length;
  const isPolyRow = ringSteps !== stepsPerBar;
  const rowGrouping = isPolyRow ? [ringSteps] : grouping;

  return (
    <div className="bf-sound-strip">
      <div className="bf-sound-strip-head">
        <div className="bf-sound-strip-num">ch {i + 1}</div>
        <input
          type="text"
          className="bf-sound-strip-name-edit"
          value={c.label}
          onChange={(e) => onLabelChange(i, e.target.value)}
          placeholder="Channel name"
          aria-label={`Channel ${i + 1} name`}
          maxLength={24}
        />
        <button
          className="bf-sound-strip-remove"
          onClick={() => onRemove(i)}
          disabled={!canRemove}
          aria-label={`Remove channel ${i + 1}`}
          title={!canRemove ? 'At least one channel required' : 'Remove this channel'}
          type="button"
        >
          ✕
        </button>
        <button
          className="bf-sound-strip-trigger"
          onClick={() => onTrigger(i)}
          aria-label={`Trigger ${c.label}`}
          type="button"
        >
          ▶
        </button>
      </div>

      <SubdivisionsBadge
        value={row.length || stepsPerBar}
        mainSteps={stepsPerBar}
        onChange={(n) => onSubdivisionsChange(i, n)}
      />

      <div
        className={`bf-sound-strip-mini ${isPolyRow ? 'poly' : ''}`}
        aria-hidden
      >
        {Array.from({ length: ringSteps }, (_, s) => {
          const v = row[s] ?? 0;
          const gi = isPolyRow
            ? s % GROUP_COLORS.length
            : groupIndexForStep(s, rowGrouping);
          const color = GROUP_COLORS[gi % GROUP_COLORS.length];
          const isCur = s === rowCursor;
          const cls = [
            'bf-mini-cell',
            v === 1 ? 'on' : v === 2 ? 'accent' : '',
            isCur ? 'cur' : '',
          ].filter(Boolean).join(' ');
          return (
            <span
              key={s}
              className={cls}
              style={{ '--grp-color': color } as React.CSSProperties}
            />
          );
        })}
      </div>

      <div className="bf-sound-strip-pickers">
        <select
          className="bf-sound-strip-select"
          value={archetypeId}
          onChange={(e) => onSwapArchetype(i, e.target.value as VoiceArchetypeId)}
          aria-label="Machine"
          title="Machine"
        >
          {MACHINE_CATEGORY_ORDER.map((cat) => {
            const ids = (Object.keys(VOICE_MACHINES) as VoiceArchetypeId[]).filter(
              (id) => MACHINE_CATEGORY[id] === cat,
            );
            if (ids.length === 0) return null;
            return (
              <optgroup key={cat} label={MACHINE_CATEGORY_LABEL[cat]}>
                {ids.map((id) => (
                  <option key={id} value={id}>{VOICE_MACHINES[id].label}</option>
                ))}
              </optgroup>
            );
          })}
        </select>
        {machine.presets && Object.keys(machine.presets).length > 0 && (
          <div className="bf-sound-preset-pills" aria-label="Machine presets">
            {Object.keys(machine.presets).map((p) => (
              <button
                key={p}
                type="button"
                className="bf-sound-preset-pill"
                onClick={() => onApplyPreset(i, p)}
                title={`Apply preset: ${p}`}
              >
                {p}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="bf-sound-strip-section-label">synth</div>
      <div className="bf-sound-strip-knobs">
        {machine.knobs.map((k) => {
          const v = cfgValues[k.id];
          const value = typeof v === 'number' ? v : k.default;
          return (
            <Knob
              key={k.id}
              label={k.label}
              value={value}
              min={k.min}
              max={k.max}
              defaultValue={k.default}
              curve={k.curve}
              unit={k.unit}
              format={k.format}
              onChange={(nv) => onSetKnob(i, k.id, nv)}
              size={48}
            />
          );
        })}
      </div>

      {machine.discrete && machine.discrete.length > 0 && (
        <div className="bf-sound-strip-discrete">
          {machine.discrete.map((d) => {
            const cur = (cfgValues[d.id] as string) ?? d.default;
            return (
              <div key={d.id} className="bf-sound-discrete">
                <div className="bf-sound-discrete-label">{d.label}</div>
                <div className="bf-sound-discrete-opts">
                  {d.options.map((opt) => (
                    <button
                      key={opt}
                      className={cur === opt ? 'on' : ''}
                      onClick={() => onSetDiscrete(i, d.id, opt)}
                      type="button"
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Disclosure
        className="bf-sound-strip-disclosure"
        summaryClassName="bf-sound-strip-section-label"
        summary={
          <span>
            color
            {c.effects.colorFx.type !== 'none' && (
              <span className="bf-sound-fx-badge">{c.effects.colorFx.type}</span>
            )}
          </span>
        }
      >
        <div className="bf-sound-fx-types">
          {COLOR_FX_TYPES.map((t) => (
            <button
              key={t}
              type="button"
              className={`bf-sound-fx-type ${c.effects.colorFx.type === t ? 'on' : ''}`}
              onClick={() => onSetColorFxType(i, t)}
              title={t}
            >
              {t === 'none' ? 'off'
                : t === 'overdrive' ? 'odv'
                : t === 'bitcrush' ? 'btc'
                : 'flt'}
            </button>
          ))}
        </div>

        {c.effects.colorFx.type === 'overdrive' && (
          <div className="bf-sound-strip-knobs">
            <Knob
              label="Drive" value={c.effects.colorFx.drive} min={0} max={1} defaultValue={0.5}
              curve="lin" unit="%" format={(v) => `${Math.round(v * 100)}`}
              onChange={(nv) => onSetColorFxParam(i, 'drive', nv)} size={42}
            />
            <Knob
              label="Tone" value={c.effects.colorFx.tone} min={200} max={6000} defaultValue={2000}
              curve="exp" unit="Hz"
              onChange={(nv) => onSetColorFxParam(i, 'tone', nv)} size={42}
            />
            <Knob
              label="Mix" value={c.effects.colorFx.mix} min={0} max={1} defaultValue={0.5}
              curve="lin" unit="%" format={(v) => `${Math.round(v * 100)}`}
              onChange={(nv) => onSetColorFxParam(i, 'mix', nv)} size={42}
            />
          </div>
        )}

        {c.effects.colorFx.type === 'bitcrush' && (
          <div className="bf-sound-strip-knobs">
            <Knob
              label="Bits" value={c.effects.colorFx.bits} min={2} max={16} defaultValue={8}
              curve="lin" unit="b" format={(v) => `${Math.round(v)}`}
              onChange={(nv) => onSetColorFxParam(i, 'bits', Math.round(nv))} size={42}
            />
            <Knob
              label="Rate" value={c.effects.colorFx.rate} min={400} max={16000} defaultValue={8000}
              curve="exp" unit="Hz"
              onChange={(nv) => onSetColorFxParam(i, 'rate', nv)} size={42}
            />
            <Knob
              label="Mix" value={c.effects.colorFx.mix} min={0} max={1} defaultValue={0.5}
              curve="lin" unit="%" format={(v) => `${Math.round(v * 100)}`}
              onChange={(nv) => onSetColorFxParam(i, 'mix', nv)} size={42}
            />
          </div>
        )}

        {c.effects.colorFx.type === 'filter' && (
          <>
            <div className="bf-sound-discrete">
              <div className="bf-sound-discrete-label">mode</div>
              <div className="bf-sound-discrete-opts">
                {(['lp', 'hp', 'bp'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={c.effects.colorFx.type === 'filter' && c.effects.colorFx.mode === m ? 'on' : ''}
                    onClick={() => onSetColorFxParam(i, 'mode', m)}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>
            <div className="bf-sound-strip-knobs">
              <Knob
                label="Cut" value={c.effects.colorFx.cutoff} min={80} max={8000} defaultValue={2000}
                curve="exp" unit="Hz"
                onChange={(nv) => onSetColorFxParam(i, 'cutoff', nv)} size={42}
              />
              <Knob
                label="Q" value={c.effects.colorFx.q} min={0.5} max={15} defaultValue={1}
                curve="exp" unit="" format={(v) => v.toFixed(1)}
                onChange={(nv) => onSetColorFxParam(i, 'q', nv)} size={42}
              />
              <Knob
                label="Mix" value={c.effects.colorFx.mix} min={0} max={1} defaultValue={1}
                curve="lin" unit="%" format={(v) => `${Math.round(v * 100)}`}
                onChange={(nv) => onSetColorFxParam(i, 'mix', nv)} size={42}
              />
            </div>
          </>
        )}
      </Disclosure>

      <Disclosure
        className="bf-sound-strip-disclosure"
        summaryClassName="bf-sound-strip-section-label"
        summary="mix"
      >
        <div className="bf-sound-strip-knobs">
          <Knob
            label="Level" value={c.effects.level} min={0} max={1} defaultValue={0.85}
            curve="lin" unit="%" format={(v) => `${Math.round(v * 100)}`}
            onChange={(nv) => onSetMixer(i, 'level', nv)} size={48}
          />
          <Knob
            label="Pan" value={c.effects.pan} min={-1} max={1} defaultValue={0}
            curve="lin" unit=""
            format={(v) => v === 0 ? 'C' : v < 0 ? `L${Math.round(-v * 100)}` : `R${Math.round(v * 100)}`}
            onChange={(nv) => onSetMixer(i, 'pan', nv)} size={48}
          />
          <Knob
            label="Rev" value={c.effects.reverbSend} min={0} max={1} defaultValue={0}
            curve="lin" unit="%" format={(v) => `${Math.round(v * 100)}`}
            onChange={(nv) => onSetMixer(i, 'reverbSend', nv)} size={48}
          />
          <Knob
            label="Dly" value={c.effects.delaySend} min={0} max={1} defaultValue={0}
            curve="lin" unit="%" format={(v) => `${Math.round(v * 100)}`}
            onChange={(nv) => onSetMixer(i, 'delaySend', nv)} size={48}
          />
        </div>
      </Disclosure>
    </div>
  );
});
