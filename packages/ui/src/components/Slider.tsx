import type { GeneSpec } from '@jazz-morph/core';

export interface SliderProps {
  label: string;
  hint?: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (value: number) => void;
  /** Tints the track — used to tell score genes from performance genes. */
  variant?: 'score' | 'perf';
  format?: (value: number) => string;
}

export function Slider({
  label,
  hint,
  min,
  max,
  step,
  value,
  onChange,
  variant = 'score',
}: SliderProps) {
  const safe = Number.isFinite(value) ? value : min;
  return (
    <label className={`slider ${variant === 'perf' ? 'perf' : ''}`}>
      <span className="slider-label">
        <b>{label}</b>
        {hint ? <span className="slider-hint">{hint}</span> : null}
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={safe}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        value={Number(safe.toFixed(4))}
        onChange={(e) => {
          const next = Number(e.target.value);
          if (Number.isFinite(next)) onChange(next);
        }}
      />
    </label>
  );
}

export function GeneSlider({
  spec,
  value,
  onChange,
  variant,
}: {
  spec: GeneSpec;
  value: number;
  onChange: (value: number) => void;
  variant: 'score' | 'perf';
}) {
  return (
    <Slider
      label={spec.label}
      hint={spec.hint}
      min={spec.min}
      max={spec.max}
      step={spec.step}
      value={value}
      onChange={onChange}
      variant={variant}
    />
  );
}
