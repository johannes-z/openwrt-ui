import type { ComponentChildren, ComponentType } from 'preact';
import { useId } from 'preact/hooks';
import { interfaces } from '../../../lib/device';
import { useData } from '../../../lib/hooks';
import type { Section } from '../../../lib/uci';
import { Check, Field, ListInput, Select, Text } from '../../../ui/kit';
import { check, range, type Rule } from './datatypes';
import type { Draft, ProtoDef, ProtoErrors, ProtoFormProps } from './types';

interface Bound {
  d: Draft;
  k: string;
  label: string;
  hint?: ComponentChildren;
  e?: ProtoErrors;
}

const err = (e: ProtoErrors | undefined, k: string) => e?.[k] || undefined;

export function TextOpt(
  p: Bound & { placeholder?: string; password?: boolean; mono?: boolean; suggestions?: readonly string[] },
) {
  const id = useId();
  return (
    <>
      <Text
        label={p.label}
        hint={p.hint}
        error={err(p.e, p.k)}
        value={p.d.str(p.k)}
        onInput={(v) => p.d.set(p.k, v)}
        placeholder={p.placeholder}
        password={p.password}
        mono={p.mono}
        list={p.suggestions?.length ? id : undefined}
      />
      {p.suggestions?.length ? (
        <datalist id={id}>
          {p.suggestions.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      ) : null}
    </>
  );
}

// `explicit` always writes 0/1 because the unset value of such options is decided by the kernel or daemon, not netifd.
export function FlagOpt(p: Omit<Bound, 'e'> & { dflt?: boolean; explicit?: boolean; onChange?: (v: boolean) => void }) {
  return (
    <Check
      label={p.label}
      hint={p.hint}
      checked={p.d.flag(p.k, p.dflt)}
      onChange={(v) => {
        if (p.explicit) p.d.set(p.k, v ? '1' : '0');
        else p.d.setFlag(p.k, v, p.dflt);
        p.onChange?.(v);
      }}
    />
  );
}

export function SelectOpt(p: Bound & { options: [string, string][]; dflt?: string; onChange?: (v: string) => void }) {
  const dflt = p.dflt ?? '';
  return (
    <Select
      label={p.label}
      hint={p.hint}
      error={err(p.e, p.k)}
      value={p.d.str(p.k) || dflt}
      onChange={(v) => {
        p.d.set(p.k, v === dflt ? '' : v);
        p.onChange?.(v);
      }}
      options={p.options}
    />
  );
}

export function ListOpt(p: Bound & { placeholder?: string; rule?: Rule; suggestions?: readonly string[] }) {
  const id = useId();
  const rule = p.rule;
  return (
    <>
      <ListInput
        label={p.label}
        hint={p.hint}
        error={err(p.e, p.k)}
        values={p.d.arr(p.k)}
        onChange={(v) => p.d.set(p.k, v)}
        placeholder={p.placeholder}
        validate={rule && ((v) => rule(v) === undefined)}
        datalist={p.suggestions?.length ? id : undefined}
      />
      {p.suggestions?.length ? (
        <datalist id={id}>
          {p.suggestions.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      ) : null}
    </>
  );
}

export function interfaceNames(network: Section[], exclude: string) {
  return network.filter((s) => s['.type'] === 'interface' && s['.name'] !== exclude).map((s) => s['.name']);
}

// LuCI's NetworkSelect with nocreate and exclude=self.
export function NetworkOpt(p: Bound & { network: Section[]; iface: string }) {
  return (
    <SelectOpt
      {...p}
      options={[['', '— unspecified —'], ...interfaceNames(p.network, p.iface).map((n): [string, string] => [n, n])]}
    />
  );
}

// LuCI's NetworkSelect with multiple=true: a list option of logical interfaces.
export function NetworksOpt(p: Bound & { candidates: string[] }) {
  const selected = p.d.arr(p.k);
  const all = [...new Set([...p.candidates, ...selected])];
  return (
    <Field label={p.label} hint={p.hint} error={err(p.e, p.k)}>
      {() => (
        <div class="proto-checks">
          {all.length === 0 && <span class="muted">No suitable interfaces</span>}
          {all.map((n) => (
            <label class="check" key={n}>
              <input
                type="checkbox"
                checked={selected.includes(n)}
                onChange={(e) =>
                  p.d.set(p.k, e.currentTarget.checked ? [...selected, n] : selected.filter((x) => x !== n))
                }
              />
              <span>{n}</span>
            </label>
          ))}
        </div>
      )}
    </Field>
  );
}

export function TextAreaOpt(p: Bound & { placeholder?: string; rows?: number }) {
  return (
    <Field label={p.label} hint={p.hint} error={err(p.e, p.k)}>
      {(id) => (
        <textarea
          id={id}
          class="proto-textarea"
          rows={p.rows ?? 6}
          value={p.d.str(p.k)}
          placeholder={p.placeholder}
          spellcheck={false}
          onInput={(ev) => p.d.set(p.k, ev.currentTarget.value)}
        />
      )}
    </Field>
  );
}

export function Group(p: { title: string; children: ComponentChildren }) {
  return (
    <section class="proto-group">
      <h3>{p.title}</h3>
      {p.children}
    </section>
  );
}

export const ifaceExists = (network: Section[], iface: string) =>
  iface !== '' && network.some((s) => s['.type'] === 'interface' && s['.name'] === iface);

// LuCI's getWANNetworks()/getWAN6Networks(): the first interface holding a default route, used for placeholders.
export function useWanAddress(v6 = false): string | undefined {
  const r = useData(interfaces);
  const wan = r.data?.find((s) => s.route?.some((rt) => rt.mask === 0 && rt.target === (v6 ? '::' : '0.0.0.0')));
  return wan?.[v6 ? 'ipv6-address' : 'ipv4-address']?.[0]?.address;
}

function withMtu(
  Advanced: ComponentType<ProtoFormProps> | undefined,
  m: NonNullable<ProtoDef['mtu']>,
  validate: ProtoDef['validate'],
): ComponentType<ProtoFormProps> {
  return function AdvancedWithMtu(p: ProtoFormProps) {
    const e = check(p.d, { mtu: range(m.min, m.max) });
    return (
      <>
        {Advanced && <Advanced {...p} />}
        <TextOpt d={p.d} e={{ ...validate?.(p.d), ...e }} k="mtu" label="Override MTU" placeholder={m.placeholder} />
      </>
    );
  };
}

// MTU is an option of these protocols' own forms in LuCI (the device MTU applies to the others).
export function mtuOption(def: ProtoDef): ProtoDef {
  const m = def.mtu;
  if (!m) return def;
  const validate = def.validate;
  return {
    ...def,
    keys: [...def.keys, 'mtu'],
    validate: (d) => ({ ...validate?.(d), ...check(d, { mtu: range(m.min, m.max) }) }),
    Advanced: withMtu(def.Advanced, m, validate),
  };
}

// A family module's protocols by UCI name, as the registry in index.ts loads them.
export const register = (defs: Record<string, ProtoDef>): Record<string, ProtoDef> =>
  Object.fromEntries(Object.entries(defs).map(([name, def]) => [name, mtuOption(def)]));
