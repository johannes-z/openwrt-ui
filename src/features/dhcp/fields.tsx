import { useId } from 'preact/hooks';
import type { useDraft } from '../../lib/draft';
import { bool, list, opt, type Section } from '../../lib/uci';
import { Check as CheckBox, Field, ListInput, Select, Text } from '../../ui/kit';
import type { Check } from './validate';

export type Draft = ReturnType<typeof useDraft>;

export interface FieldSpec {
  key: string;
  label: string;
  kind?: 'text' | 'list' | 'flag' | 'select' | 'textarea';
  hint?: string;
  placeholder?: string;
  // Applied to each list entry.
  check?: Check;
  required?: boolean;
  // Choices of a select; suggestions of a text or list field.
  options?: [string, string][];
  // Value a flag has when the option is unset (as the init script reads it).
  dflt?: boolean;
  // Like LuCI's depends(): hidden fields keep their value but are not validated.
  show?: (d: Draft) => boolean;
}

export function fieldError(f: FieldSpec, d: Draft): string | undefined {
  if (f.show && !f.show(d)) return undefined;
  if (f.kind === 'flag') return undefined;
  if (f.kind === 'list') {
    const v = d.arr(f.key);
    if (f.required && !v.length) return 'Required';
    for (const item of v) {
      const e = f.check?.(item);
      if (e) return `${item}: ${e}`;
    }
    return undefined;
  }
  const v = d.str(f.key);
  if (!v) return f.required ? 'Required' : undefined;
  return f.check?.(v);
}

export function fieldErrors(fields: FieldSpec[], d: Draft): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of fields) {
    const e = fieldError(f, d);
    if (e) out[f.key] = e;
  }
  return out;
}

export function FieldInput(props: { f: FieldSpec; d: Draft; error?: string }) {
  const { f, d } = props;
  const id = useId();
  if (f.show && !f.show(d)) return null;
  const error = props.error ?? fieldError(f, d);
  const datalist = f.options && f.kind !== 'select' && (
    <datalist id={id}>
      {f.options.map(([v, l]) => (
        <option key={v} value={v}>
          {l === v ? '' : l}
        </option>
      ))}
    </datalist>
  );
  switch (f.kind) {
    case 'flag':
      return (
        <CheckBox
          label={f.label}
          checked={d.flag(f.key, f.dflt)}
          onChange={(v) => d.setFlag(f.key, v, f.dflt)}
          hint={f.hint}
        />
      );
    case 'select':
      return (
        <Select
          label={f.label}
          value={d.str(f.key)}
          onChange={(v) => d.set(f.key, v)}
          options={f.options ?? []}
          hint={f.hint}
          error={error}
        />
      );
    case 'list':
      return (
        <>
          {datalist}
          <ListInput
            label={f.label}
            values={d.arr(f.key)}
            onChange={(v) => d.set(f.key, v)}
            placeholder={f.placeholder}
            validate={f.check && ((v) => !f.check?.(v))}
            datalist={f.options && id}
            hint={f.hint}
            error={error}
          />
        </>
      );
    case 'textarea':
      return (
        <Field label={f.label} hint={f.hint} error={error}>
          {(fid) => (
            <textarea
              id={fid}
              class="mono"
              rows={4}
              value={d.str(f.key)}
              placeholder={f.placeholder}
              onInput={(e) => d.set(f.key, e.currentTarget.value)}
            />
          )}
        </Field>
      );
    default:
      return (
        <>
          {datalist}
          <Text
            label={f.label}
            value={d.str(f.key)}
            onInput={(v) => d.set(f.key, v)}
            placeholder={f.placeholder}
            list={f.options && id}
            hint={f.hint}
            error={error}
          />
        </>
      );
  }
}

export function Fields(props: { fields: FieldSpec[]; d: Draft }) {
  return (
    <>
      {props.fields.map((f) => (
        <FieldInput key={f.key} f={f} d={props.d} />
      ))}
    </>
  );
}

export function cellText(f: FieldSpec, s: Section): string {
  if (f.kind === 'flag') return bool(s, f.key, f.dflt) ? 'yes' : '';
  const v = f.kind === 'list' ? list(s, f.key).join(', ') : (opt(s, f.key) ?? '');
  return f.options?.find(([k]) => k === v)?.[1] ?? v;
}
