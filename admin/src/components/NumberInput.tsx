import { useEffect, useState, type CSSProperties } from 'react';

/**
 * A number box you can clear and retype freely. It never corrects what you type; instead it shows a
 * warning underneath when the value is missing or out of range, and the server checks it on save.
 * An empty box sends NaN (or null when `optional`), which saving rejects with a message.
 */
export function NumberInput({
  value,
  onChange,
  min,
  max,
  zeroOff = false,
  optional = false,
  warning,
  style,
  title,
}: {
  value: number | null;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  /** 0 is allowed as "off" even below `min`. */
  zeroOff?: boolean;
  /** Empty is allowed and means "no limit" (sends null). */
  optional?: boolean;
  /** An extra warning, e.g. shortest above longest. */
  warning?: string | null;
  style?: CSSProperties;
  title?: string;
}) {
  const [text, setText] = useState(value == null || Number.isNaN(value) ? '' : String(value));
  // Follow outside changes (another field adjusting this one, or loading a channel).
  useEffect(() => {
    const shown = text.trim() === '' ? (optional ? null : NaN) : Number(text);
    if (!Object.is(shown, value)) setText(value == null || Number.isNaN(value) ? '' : String(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const n = text.trim() === '' ? null : Number(text);
  const range = min !== undefined && max !== undefined ? `${zeroOff ? `0 or ` : ''}${min}–${max}` : min !== undefined ? `${min} or more` : '';
  let problem: string | null = null;
  if (n === null) problem = optional ? null : 'Enter a number';
  else if (!Number.isInteger(n)) problem = 'Use a whole number';
  else if (!(zeroOff && n === 0) && ((min !== undefined && n < min) || (max !== undefined && n > max))) problem = `Must be ${range}`;
  problem ??= warning ?? null;

  return (
    <>
      <input
        type="number"
        inputMode="numeric"
        value={text}
        title={title}
        style={style}
        aria-invalid={!!problem}
        className={problem ? 'invalid' : undefined}
        onChange={(e) => {
          const t = e.target.value;
          setText(t);
          if (t.trim() === '') onChange(optional ? (null as unknown as number) : NaN);
          else onChange(Number(t));
        }}
      />
      {problem && <span className="field-warning">{problem}</span>}
    </>
  );
}
