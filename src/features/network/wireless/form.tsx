import type { ComponentChildren } from 'preact';
import type { useDraft } from '../../../lib/draft';
import { Check, ListInput, Select, Text } from '../../../ui/kit';

type Draft = ReturnType<typeof useDraft>;

export function bind(d: Draft, errors: Record<string, string>) {
  return {
    text: (
      k: string,
      label: string,
      o: { placeholder?: string; hint?: ComponentChildren; password?: boolean; mono?: boolean; list?: string } = {},
    ) => <Text label={label} value={d.str(k)} onInput={(v) => d.set(k, v)} error={errors[k]} {...o} />,
    flag: (k: string, label: string, o: { dflt?: boolean; hint?: ComponentChildren } = {}) => (
      <Check label={label} checked={d.flag(k, o.dflt)} onChange={(v) => d.setFlag(k, v, o.dflt)} hint={o.hint} />
    ),
    select: (
      k: string,
      label: string,
      opts: [string, string][],
      o: { dflt?: string; hint?: ComponentChildren } = {},
    ) => (
      <Select
        label={label}
        value={d.str(k) || (o.dflt ?? '')}
        onChange={(v) => d.set(k, v === o.dflt ? '' : v)}
        options={opts}
        error={errors[k]}
        hint={o.hint}
      />
    ),
    list: (k: string, label: string, o: { placeholder?: string; hint?: ComponentChildren; datalist?: string } = {}) => (
      <ListInput label={label} values={d.arr(k)} onChange={(v) => d.set(k, v)} error={errors[k]} {...o} />
    ),
  };
}

export type Bound = ReturnType<typeof bind>;
