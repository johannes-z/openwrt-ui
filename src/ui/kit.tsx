import type { ButtonHTMLAttributes, ComponentChildren } from 'preact';
import { useEffect, useId, useMemo, useRef, useState } from 'preact/hooks';
import { attempt, notify } from './toast';

export function Page(props: { title: string; actions?: ComponentChildren; children: ComponentChildren }) {
  return (
    <section class="page">
      <header class="page-head">
        <h1>{props.title}</h1>
        <div class="row">{props.actions}</div>
      </header>
      {props.children}
    </section>
  );
}

export function Card(props: {
  title?: ComponentChildren;
  actions?: ComponentChildren;
  class?: string;
  children: ComponentChildren;
}) {
  return (
    <div class={`card ${props.class ?? ''}`}>
      {(props.title || props.actions) && (
        <div class="card-head">
          <h2>{props.title}</h2>
          <div class="row">{props.actions}</div>
        </div>
      )}
      {props.children}
    </div>
  );
}

type BtnProps = Omit<ButtonHTMLAttributes, 'class'> & {
  class?: string;
  kind?: 'primary' | 'danger' | 'ghost';
  small?: boolean;
};

export function Button({ kind, small, class: cls, ...rest }: BtnProps) {
  return <button type="button" class={`btn ${kind ?? ''} ${small ? 'sm' : ''} ${cls ?? ''}`} {...rest} />;
}

// Disables itself while the async handler runs, preventing double submits.
export function AsyncButton(props: Omit<BtnProps, 'onClick'> & { onClick: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  const { onClick, disabled, children, ...rest } = props;
  return (
    <Button
      {...rest}
      disabled={busy || disabled}
      aria-busy={busy}
      onClick={() => {
        setBusy(true);
        onClick()
          .catch(notify.error)
          .finally(() => setBusy(false));
      }}
    >
      {children}
    </Button>
  );
}

export function Badge(props: {
  tone?: 'ok' | 'warn' | 'bad' | 'info' | 'muted';
  children: ComponentChildren;
  title?: string;
}) {
  return (
    <span class={`badge ${props.tone ?? 'muted'}`} title={props.title}>
      {props.children}
    </span>
  );
}

export function Dot(props: { on: boolean; title?: string }) {
  return <span class={`dot ${props.on ? 'on' : ''}`} title={props.title ?? (props.on ? 'Online' : 'Offline')} />;
}

export function Meter(props: { value: number; max: number; label?: string; warnAt?: number }) {
  const p = props.max > 0 ? Math.min(100, (props.value / props.max) * 100) : 0;
  const tone = p >= (props.warnAt ?? 90) ? 'bad' : p >= (props.warnAt ?? 90) - 20 ? 'warn' : 'ok';
  return (
    <div class="meter" title={props.label}>
      <div class={`meter-fill ${tone}`} style={{ width: `${p}%` }} />
    </div>
  );
}

export function KV(props: { rows: [ComponentChildren, ComponentChildren][] }) {
  return (
    <dl class="kv">
      {props.rows.map(([k, v], i) => (
        <div key={i}>
          <dt>{k}</dt>
          <dd>{v ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

export function ErrorBox(props: { error?: string }) {
  return props.error ? (
    <div class="error-box" role="alert">
      {props.error}
    </div>
  ) : null;
}

export function Loading(props: { lines?: number }) {
  return (
    <div class="skeleton" aria-busy="true">
      {Array.from({ length: props.lines ?? 3 }, (_, i) => (
        <div key={i} />
      ))}
    </div>
  );
}

// `invalid` marks a tab whose fields have errors.
export function Tabs<T extends string>(props: {
  tabs: [T, string, invalid?: boolean][];
  value: T;
  onChange: (t: T) => void;
}) {
  const keys = props.tabs.map(([k]) => k);
  const move = (key: string, i: number, tab: HTMLElement) => {
    const n = keys.length;
    const to = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: n - 1 }[key];
    if (to === undefined) return false;
    const j = (to + n) % n;
    const target = keys[j];
    const el = tab.parentElement?.children[j];
    if (target === undefined) return false;
    props.onChange(target);
    if (el instanceof HTMLElement) el.focus();
    return true;
  };
  return (
    <div class="tabs" role="tablist">
      {props.tabs.map(([k, label, invalid], i) => (
        <button
          type="button"
          key={k}
          role="tab"
          aria-selected={k === props.value}
          tabIndex={k === props.value ? 0 : -1}
          onClick={() => props.onChange(k)}
          onKeyDown={(e) => {
            if (move(e.key, i, e.currentTarget)) e.preventDefault();
          }}
        >
          {label}
          {invalid && (
            <span class="tab-err" aria-hidden="true">
              !
            </span>
          )}
          {invalid && <span class="visually-hidden"> (has errors)</span>}
        </button>
      ))}
    </div>
  );
}

export function Modal(props: {
  title: string;
  onClose: () => void;
  footer?: ComponentChildren;
  wide?: boolean;
  children: ComponentChildren;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} class={`modal ${props.wide ? 'wide' : ''}`} onClose={props.onClose} onCancel={props.onClose}>
      <form method="dialog" class="modal-head">
        <h2>{props.title}</h2>
        <button class="btn ghost sm" aria-label="Close">
          ✕
        </button>
      </form>
      <div class="modal-body">{props.children}</div>
      {props.footer && <div class="modal-foot">{props.footer}</div>}
    </dialog>
  );
}

// Footer of an editor dialog: optional extra actions, Cancel, and Save, which stages the changes and closes the dialog.
export function SaveFooter(props: {
  onClose: () => void;
  save: () => Promise<unknown>;
  invalid?: boolean;
  done?: string;
  children?: ComponentChildren;
}) {
  return (
    <>
      {props.children}
      <Button onClick={props.onClose}>Cancel</Button>
      <AsyncButton
        kind="primary"
        disabled={props.invalid}
        onClick={() =>
          attempt(async () => {
            await props.save();
            props.onClose();
          }, props.done ?? 'Changes staged')
        }
      >
        Save
      </AsyncButton>
    </>
  );
}

export function Field(props: {
  label: string;
  hint?: ComponentChildren;
  error?: string | false;
  children: (id: string) => ComponentChildren;
}) {
  const id = useId();
  return (
    <div class={`field ${props.error ? 'invalid' : ''}`}>
      <label for={id}>{props.label}</label>
      <div>
        {props.children(id)}
        {props.error ? <small class="err">{props.error}</small> : props.hint && <small>{props.hint}</small>}
      </div>
    </div>
  );
}

type InputBase = { label: string; hint?: ComponentChildren; error?: string | false };

export function Text(
  props: InputBase & {
    value: string;
    onInput: (v: string) => void;
    placeholder?: string;
    password?: boolean;
    list?: string;
    mono?: boolean;
  },
) {
  const [show, setShow] = useState(false);
  return (
    <Field label={props.label} hint={props.hint} error={props.error}>
      {(id) => (
        <div class="input-wrap">
          {props.password && !show ? (
            <input
              id={id}
              type="password"
              value={props.value}
              placeholder={props.placeholder}
              autocomplete="new-password"
              onInput={(e) => props.onInput(e.currentTarget.value)}
            />
          ) : (
            <input
              id={id}
              class={props.mono ? 'mono' : ''}
              type="text"
              value={props.value}
              placeholder={props.placeholder}
              list={props.list}
              autocomplete="off"
              spellcheck={false}
              onInput={(e) => props.onInput(e.currentTarget.value)}
            />
          )}
          {props.password && (
            <button type="button" class="btn ghost sm" onClick={() => setShow(!show)} aria-label="Toggle visibility">
              {show ? 'Hide' : 'Show'}
            </button>
          )}
        </div>
      )}
    </Field>
  );
}

export function Select(
  props: InputBase & { value: string; onChange: (v: string) => void; options: [string, string][] },
) {
  const known = props.options.some(([v]) => v === props.value);
  return (
    <Field label={props.label} hint={props.hint} error={props.error}>
      {(id) => (
        <select id={id} value={props.value} onChange={(e) => props.onChange(e.currentTarget.value)}>
          {!known && <option value={props.value}>{props.value || '—'}</option>}
          {props.options.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

export function Check(props: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  hint?: ComponentChildren;
}) {
  return (
    <div class="field">
      <span />
      <label class="check">
        <input type="checkbox" checked={props.checked} onChange={(e) => props.onChange(e.currentTarget.checked)} />
        <span>{props.label}</span>
        {props.hint && <small>{props.hint}</small>}
      </label>
    </div>
  );
}

export function Switch(props: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <input
      type="checkbox"
      role="switch"
      class="switch"
      aria-label={props.label}
      title={props.label}
      checked={props.checked}
      onChange={(e) => props.onChange(e.currentTarget.checked)}
    />
  );
}

export function ListInput(
  props: InputBase & {
    values: string[];
    onChange: (v: string[]) => void;
    placeholder?: string;
    validate?: (v: string) => boolean;
    datalist?: string;
  },
) {
  const [draft, setDraft] = useState('');
  const addDraft = () => {
    const v = draft.trim();
    if (!v) return;
    props.onChange([...props.values, v]);
    setDraft('');
  };
  const bad = props.validate ? props.values.filter((v) => !props.validate?.(v)) : [];
  return (
    <Field
      label={props.label}
      hint={props.hint}
      error={props.error || (bad.length > 0 && `Invalid: ${bad.join(', ')}`)}
    >
      {(id) => (
        <div class="list-input">
          {props.values.map((v, i) => (
            <span class={`chip ${bad.includes(v) ? 'bad' : ''}`} key={`${v}-${i}`}>
              {v}
              <button
                type="button"
                aria-label={`Remove ${v}`}
                onClick={() => props.onChange(props.values.filter((_, j) => j !== i))}
              >
                ✕
              </button>
            </span>
          ))}
          <input
            id={id}
            value={draft}
            placeholder={props.placeholder}
            list={props.datalist}
            onInput={(e) => setDraft(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                addDraft();
              }
            }}
            onBlur={addDraft}
          />
        </div>
      )}
    </Field>
  );
}

export interface Column<T> {
  key: string;
  label: ComponentChildren;
  render: (row: T) => ComponentChildren;
  sort?: (row: T) => string | number;
  class?: string;
}

export function Table<T>(props: {
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string;
  empty?: ComponentChildren;
  rowClass?: (row: T) => string;
  initialSort?: string;
  // Enables a drag handle per row; `target` is the row the dragged one was dropped on (or moved onto by arrow keys).
  onMove?: (row: T, target: T) => void;
}) {
  const [drag, setDrag] = useState<{ armed?: string; dragging?: string; over?: string }>({});
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | undefined>(
    props.initialSort ? { key: props.initialSort, dir: 1 } : undefined,
  );
  const rows = useMemo(() => {
    const col = props.columns.find((c) => c.key === sort?.key);
    if (!col?.sort || !sort) return props.rows;
    const get = col.sort;
    return [...props.rows].sort((a, b) => {
      const x = get(a);
      const y = get(b);
      return (
        (typeof x === 'number' && typeof y === 'number'
          ? x - y
          : String(x).localeCompare(String(y), undefined, { numeric: true })) * sort.dir
      );
    });
  }, [props.rows, props.columns, sort]);
  return (
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            {props.onMove && <th class="drag-cell" aria-label="Order" />}
            {props.columns.map((c) => (
              <th
                key={c.key}
                class={c.class}
                aria-sort={sort?.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}
              >
                {c.sort ? (
                  <button
                    type="button"
                    onClick={() => setSort({ key: c.key, dir: sort?.key === c.key ? (sort.dir === 1 ? -1 : 1) : 1 })}
                  >
                    {c.label}
                  </button>
                ) : (
                  c.label
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const k = props.rowKey(r);
            const move = props.onMove;
            const from = rows.findIndex((x) => props.rowKey(x) === drag.dragging);
            const dropClass =
              drag.over === k && from >= 0 && from !== i ? (from < i ? 'drop-after' : 'drop-before') : '';
            return (
              <tr
                key={k}
                class={`${props.rowClass?.(r) ?? ''} ${dropClass} ${drag.dragging === k ? 'dragging' : ''}`}
                draggable={move ? drag.armed === k || drag.dragging === k : undefined}
                onDragStart={
                  move &&
                  ((e) => {
                    e.dataTransfer?.setData('text/plain', k);
                    setDrag({ dragging: k });
                  })
                }
                onDragOver={
                  move &&
                  ((e) => {
                    if (!drag.dragging) return;
                    e.preventDefault();
                    if (drag.over !== k) setDrag((d) => ({ ...d, over: k }));
                  })
                }
                onDrop={
                  move &&
                  ((e) => {
                    e.preventDefault();
                    const source = rows[from];
                    setDrag({});
                    if (source && source !== r) move(source, r);
                  })
                }
                onDragEnd={move && (() => setDrag({}))}
              >
                {move && (
                  <td class="drag-cell">
                    <button
                      type="button"
                      class="drag-handle"
                      title="Drag to reorder"
                      aria-label="Reorder: drag, or press the up and down arrow keys"
                      onPointerDown={() => setDrag({ armed: k })}
                      onPointerUp={() => setDrag((d) => (d.dragging ? d : {}))}
                      onKeyDown={(e) => {
                        const target =
                          e.key === 'ArrowUp' ? rows[i - 1] : e.key === 'ArrowDown' ? rows[i + 1] : undefined;
                        if (!target) return;
                        e.preventDefault();
                        move(r, target);
                      }}
                    >
                      ⠿
                    </button>
                  </td>
                )}
                {props.columns.map((c) => (
                  <td key={c.key} class={c.class}>
                    {c.render(r)}
                  </td>
                ))}
              </tr>
            );
          })}
          {rows.length === 0 && (
            <tr>
              <td colSpan={props.columns.length + (props.onMove ? 1 : 0)} class="empty">
                {props.empty ?? 'Nothing here yet.'}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

export function Search(props: { value: string; onInput: (v: string) => void; placeholder?: string }) {
  return (
    <input
      type="search"
      class="search"
      value={props.value}
      placeholder={props.placeholder ?? 'Filter…'}
      onInput={(e) => props.onInput(e.currentTarget.value)}
    />
  );
}

export function Pre(props: { text: string; class?: string }) {
  return <pre class={`output ${props.class ?? ''}`}>{props.text}</pre>;
}

// One entry of a multi-line list: identity on the left, details in the middle, actions on the right.
export function ListItem(props: {
  head: ComponentChildren;
  actions?: ComponentChildren;
  class?: string;
  children?: ComponentChildren;
}) {
  return (
    <div class={`list-item ${props.class ?? ''}`}>
      <div class="list-head">{props.head}</div>
      <div class="list-body">{props.children}</div>
      {props.actions && <div class="list-actions">{props.actions}</div>}
    </div>
  );
}

// Entries may be `false` so callers can include optional facts inline.
export function Facts(props: { items: ([ComponentChildren, ComponentChildren] | false)[] }) {
  return (
    <div class="facts">
      {props.items
        .filter((x) => x !== false)
        .map(([k, v], i) => (
          <span key={i}>
            <i>{k}</i> {v}
          </span>
        ))}
    </div>
  );
}

// A row of mutually exclusive buttons; `tone` colors the selected option (e.g. green accept, red drop).
export function Segmented(props: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: [value: string, label: string, tone?: 'ok' | 'warn' | 'bad' | 'info'][];
}) {
  return (
    <div class="seg" role="radiogroup" aria-label={props.label}>
      {props.options.map(([v, l, tone]) => (
        <button
          type="button"
          key={v}
          role="radio"
          aria-checked={props.value === v}
          class={tone ?? ''}
          onClick={() => props.onChange(v)}
        >
          {l}
        </button>
      ))}
    </div>
  );
}
