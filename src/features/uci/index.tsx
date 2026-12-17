import { useState } from 'preact/hooks';
import { useDraft } from '../../lib/draft';
import { useData } from '../../lib/hooks';
import { call, RpcError, UBUS_PERMISSION_DENIED } from '../../lib/rpc';
import * as uci from '../../lib/uci';
import { options, type Section } from '../../lib/uci';
import { AsyncButton, Button, Card, ErrorBox, ListInput, Loading, Page, Search } from '../../ui/kit';
import { attempt } from '../../ui/toast';

const NAME = /^[a-zA-Z0-9_]+$/;

// Generic editor for every UCI config, covering settings that have no dedicated page.
export function UciEditor() {
  const configs = useData(async () => (await call<{ configs: string[] }>('uci', 'configs')).configs.sort());
  const [config, setConfig] = useState('');
  const current = config || configs.data?.[0] || '';
  const [q, setQ] = useState('');
  return (
    <Page
      title="UCI editor"
      actions={
        <>
          <Search value={q} onInput={setQ} placeholder="Filter sections/options" />
          <select
            style={{ width: 'auto' }}
            value={current}
            onChange={(e) => setConfig(e.currentTarget.value)}
            aria-label="Configuration"
          >
            {configs.data?.map((c) => (
              <option key={c} value={c}>
                /etc/config/{c}
              </option>
            ))}
          </select>
        </>
      }
    >
      <ErrorBox error={configs.error} />
      <div class="warnbox">
        Low-level access to every setting. Changes are staged like everywhere else and only take effect after Save &amp;
        Apply.
      </div>
      {current && <ConfigView key={current} config={current} q={q.toLowerCase()} />}
    </Page>
  );
}

function ConfigView(props: { config: string; q: string }) {
  // Read-only logins may not read every config (e.g. rpcd with its password hashes).
  const data = useData(async () => {
    try {
      return { sections: await uci.load(props.config), denied: false };
    } catch (e) {
      if (e instanceof RpcError && e.code === UBUS_PERMISSION_DENIED) return { sections: [], denied: true };
      throw e;
    }
  }, [props.config]);
  const [type, setType] = useState('');
  const [name, setName] = useState('');
  const all = data.data?.sections ?? [];
  const label = (s: Section) => {
    const i = all.filter((x) => x['.type'] === s['.type']).indexOf(s);
    return s['.anonymous'] ? `@${s['.type']}[${i}]` : s['.name'];
  };
  const sections = all.filter((s) => !props.q || JSON.stringify(s).toLowerCase().includes(props.q));
  return (
    <div class="stack">
      <ErrorBox error={data.error} />
      {data.status === 'loading' && <Loading lines={8} />}
      {data.data?.denied && <div class="note">/etc/config/{props.config} is readable by administrators only.</div>}
      {sections.map((s) => (
        <SectionCard key={s['.name']} config={props.config} s={s} label={label(s)} />
      ))}
      {!data.data?.denied && (
        <Card title="Add section">
          <div class="row">
            <input
              style={{ width: '160px' }}
              value={type}
              onInput={(e) => setType(e.currentTarget.value)}
              placeholder="type, e.g. rule"
              aria-label="Section type"
            />
            <input
              style={{ width: '160px' }}
              value={name}
              onInput={(e) => setName(e.currentTarget.value)}
              placeholder="name (optional)"
              aria-label="Section name"
            />
            <AsyncButton
              kind="primary"
              disabled={!NAME.test(type) || (name !== '' && !NAME.test(name))}
              onClick={() =>
                attempt(async () => {
                  await uci.add(props.config, type, {}, name || undefined);
                  setType('');
                  setName('');
                }, 'Section added (staged)')
              }
            >
              Add
            </AsyncButton>
          </div>
        </Card>
      )}
    </div>
  );
}

function SectionCard(props: { config: string; s: Section; label: string }) {
  const d = useDraft(options(props.s));
  const [key, setKey] = useState('');
  const [val, setVal] = useState('');
  const dirty = JSON.stringify(d.draft) !== JSON.stringify(options(props.s));
  const keys = Object.keys(d.draft).filter(
    (k) => d.draft[k] !== '' && !(Array.isArray(d.draft[k]) && d.draft[k].length === 0),
  );
  return (
    <Card
      title={
        <span>
          <code>{props.s['.type']}</code> {props.label}
        </span>
      }
      actions={
        <>
          <AsyncButton
            small
            kind="primary"
            disabled={!dirty}
            onClick={() =>
              attempt(() => uci.saveDiff(props.config, props.s['.name'], options(props.s), d.draft), 'Changes staged')
            }
          >
            Save
          </AsyncButton>
          <AsyncButton
            small
            kind="danger"
            onClick={() =>
              confirm(`Delete ${props.label}?`)
                ? attempt(() => uci.remove(props.config, props.s['.name']), 'Section deleted (staged)')
                : Promise.resolve()
            }
          >
            Delete
          </AsyncButton>
        </>
      }
    >
      {keys.map((k) => {
        const v = d.draft[k];
        return Array.isArray(v) ? (
          <ListInput key={k} label={k} values={v} onChange={(nv) => d.set(k, nv)} />
        ) : (
          <div class="field" key={k}>
            <label>{k}</label>
            <div class="input-wrap">
              <input class="mono" value={v} onInput={(e) => d.set(k, e.currentTarget.value)} aria-label={k} />
              <Button small kind="ghost" title="Convert to list" onClick={() => d.set(k, v ? [v] : [])}>
                [ ]
              </Button>
              <Button small kind="ghost" title="Remove option" onClick={() => d.set(k, '')}>
                ✕
              </Button>
            </div>
          </div>
        );
      })}
      <div class="row" style={{ marginTop: '6px' }}>
        <input
          style={{ width: '160px' }}
          value={key}
          onInput={(e) => setKey(e.currentTarget.value)}
          placeholder="new option"
          aria-label="New option name"
        />
        <input
          class="grow mono"
          style={{ width: 'auto' }}
          value={val}
          onInput={(e) => setVal(e.currentTarget.value)}
          placeholder="value"
          aria-label="New option value"
        />
        <Button
          small
          disabled={!NAME.test(key) || keys.includes(key)}
          onClick={() => {
            d.set(key, val);
            setKey('');
            setVal('');
          }}
        >
          Add option
        </Button>
      </div>
    </Card>
  );
}
