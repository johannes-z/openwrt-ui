import { useState } from 'preact/hooks';
import { features } from '../../lib/features';
import { bytes } from '../../lib/format';
import { useData } from '../../lib/hooks';
import { call, exec, RpcError, UBUS_NOT_FOUND, UBUS_PERMISSION_DENIED } from '../../lib/rpc';
import { AsyncButton, Button, Card, ErrorBox, Loading, Page, Tabs } from '../../ui/kit';
import { attempt } from '../../ui/toast';
import { restartFirewall } from './CustomRules';
import { IPT_TABLES, type IptChain, parseIptables } from './iptables';
import { CHAIN_TITLES, type Chip, FAMILY_TITLES, hasLegacyRules, HOOK_TEXT, type NftTable, parseNft } from './nft';

async function exists(path: string) {
  try {
    await call('file', 'stat', { path });
    return true;
  } catch (e) {
    if (e instanceof RpcError && e.code === UBUS_NOT_FOUND) return false;
    throw e;
  }
}

async function run(cmd: string, args: string[]) {
  const r = await exec(cmd, args);
  if (r.code !== 0) throw new Error(`${cmd} ${args.join(' ')}: ${r.stderr.trim() || `exit code ${r.code}`}`);
  return r.stdout;
}

// LuCI's legacy check reads iptables(-legacy)-save; only administrators may run it, others skip the check.
async function legacyRules(): Promise<boolean | undefined> {
  const save = async (v6: boolean) => {
    const base = v6 ? '/usr/sbin/ip6tables' : '/usr/sbin/iptables';
    const cmd = (await exists(`${base}-legacy-save`)) ? `${base}-legacy-save` : `${base}-save`;
    return (await exists(cmd)) ? run(cmd, []) : '';
  };
  try {
    const [v4, v6] = await Promise.all([save(false), save(true)]);
    return hasLegacyRules(v4) || hasLegacyRules(v6);
  } catch (e) {
    if (e instanceof RpcError && e.code === UBUS_PERMISSION_DENIED) return undefined;
    throw e;
  }
}

const anchor = (...parts: string[]) => `fw-${parts.join('-').replace(/[^\w-]/g, '_')}`;
const jumpTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

function ChipView(props: { chip: Chip; family: string; table: string }) {
  const { chip } = props;
  if (chip.jump)
    return (
      <span class="badge muted" title={chip.title}>
        {chip.text}{' '}
        <button type="button" class="link" onClick={() => jumpTo(anchor(props.family, props.table, chip.jump ?? ''))}>
          {chip.jump}
        </button>
      </span>
    );
  return (
    <span class="badge muted" title={chip.title}>
      {chip.text}
    </span>
  );
}

function NftTableView(props: { t: NftTable }) {
  const { t } = props;
  return (
    <Card title={`${FAMILY_TITLES[t.family] ?? `"${t.family}" table`} "${t.name}"`}>
      {t.chains.map((c) => (
        <section key={c.name} class="nft-chain">
          <h3 id={anchor(t.family, t.name, c.name)}>
            {CHAIN_TITLES[c.type ?? ''] ?? 'Rule container chain'} "{c.name}"
          </h3>
          {c.hook && (
            <p class="muted small">
              Hook <b>{c.hook}</b> ({HOOK_TEXT[c.hook] ?? c.hook}), priority <b>{c.prio}</b>, policy <b>{c.policy}</b> (
              {c.policy === 'drop' ? 'drop unmatched packets' : 'continue processing unmatched packets'})
            </p>
          )}
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th class="fit">Traffic</th>
                  <th>Rule matches</th>
                  <th>Rule actions</th>
                </tr>
              </thead>
              <tbody>
                {c.rules.map((r, i) => (
                  <tr key={i}>
                    <td
                      class="fit nowrap"
                      title={r.counter ? `${r.counter.packets} packets, ${r.counter.bytes} bytes` : undefined}
                    >
                      {r.counter ? bytes(r.counter.bytes) : <span class="muted">—</span>}
                    </td>
                    <td>
                      <div class="row">
                        {r.comment && (
                          <span class="badge info" title="Rule comment">
                            {r.comment}
                          </span>
                        )}
                        {r.matches.length ? (
                          r.matches.map((m, j) => <ChipView key={j} chip={m} family={t.family} table={t.name} />)
                        ) : (
                          <span class="badge muted">
                            <em>Any packet</em>
                          </span>
                        )}
                      </div>
                    </td>
                    <td>
                      <div class="row">
                        {r.actions.map((a, j) => (
                          <ChipView key={j} chip={a} family={t.family} table={t.name} />
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
                {c.rules.length === 0 && (
                  <tr>
                    <td colSpan={3} class="empty">
                      No rules in this chain
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </Card>
  );
}

function NftView(props: { onIptables: () => void }) {
  const data = useData(async () => {
    const [json, legacy] = await Promise.all([
      run('/usr/sbin/nft', ['--terse', '--json', 'list', 'ruleset']).then((t): unknown => JSON.parse(t)),
      legacyRules(),
    ]);
    return { tables: parseNft(json), legacy };
  });
  return (
    <>
      <div class="row">
        <Button small onClick={data.reload}>
          Refresh
        </Button>
      </div>
      <ErrorBox error={data.error} />
      {data.data?.legacy && (
        <div class="warnbox row">
          <span class="grow">
            Legacy iptables rules are present. Mixing iptables and nftables rules is discouraged and may lead to
            incomplete traffic filtering.
          </span>
          <Button small onClick={props.onIptables}>
            Show iptables rules
          </Button>
        </div>
      )}
      {data.data ? (
        data.data.tables.length ? (
          <div class="stack">
            {data.data.tables.map((t) => (
              <NftTableView key={`${t.family}/${t.name}`} t={t} />
            ))}
          </div>
        ) : (
          <p class="muted">No nftables ruleset loaded.</p>
        )
      ) : (
        !data.error && <Loading lines={10} />
      )}
    </>
  );
}

const count = (n: number, raw: boolean, unit: 'B' | '') =>
  raw
    ? String(n)
    : unit
      ? bytes(n)
      : n >= 1e6
        ? `${(n / 1e6).toFixed(2)} M`
        : n >= 1e3
          ? `${(n / 1e3).toFixed(2)} k`
          : String(n);

function IptChainView(props: { c: IptChain; id: (chain: string) => string; known: Set<string>; raw: boolean }) {
  const { c, raw } = props;
  return (
    <section class="nft-chain">
      <h3 id={props.id(c.name)}>
        Chain <em>{c.name}</em>{' '}
        <span class="muted small">
          {c.policy
            ? `(policy ${c.policy.target}, ${count(c.policy.packets, raw, '')} packets, ${count(c.policy.bytes, raw, 'B')})`
            : `(${c.references ?? 0} references)`}
        </span>
      </h3>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>Pkts.</th>
              <th>Traffic</th>
              <th>Target</th>
              <th>Prot.</th>
              <th>In</th>
              <th>Out</th>
              <th>Source</th>
              <th>Destination</th>
              <th>Options</th>
              <th>Comment</th>
            </tr>
          </thead>
          <tbody>
            {c.rules.map((r) => (
              <tr key={r.num}>
                <td>{r.num}</td>
                <td class="nowrap">{count(r.packets, raw, '')}</td>
                <td class="nowrap">{count(r.bytes, raw, 'B')}</td>
                <td>
                  {props.known.has(r.target) ? (
                    <button type="button" class="link" onClick={() => jumpTo(props.id(r.target))}>
                      {r.target}
                    </button>
                  ) : (
                    r.target || '-'
                  )}
                </td>
                <td>{r.proto}</td>
                <td>{r.in}</td>
                <td>{r.out}</td>
                <td class="mono small">{r.source}</td>
                <td class="mono small">{r.destination}</td>
                <td class="mono small">{r.options || '-'}</td>
                <td class="small">{r.comment || '-'}</td>
              </tr>
            ))}
            {c.rules.length === 0 && (
              <tr>
                <td colSpan={11} class="empty">
                  No rules in this chain.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function IptablesView() {
  const [v6, setV6] = useState(false);
  const [hideEmpty, setHideEmpty] = useState(false);
  const [raw, setRaw] = useState(false);
  const has6 = useData(() => exists('/usr/sbin/ip6tables'));
  const cmd = v6 ? '/usr/sbin/ip6tables' : '/usr/sbin/iptables';
  const data = useData(
    () =>
      Promise.all(
        IPT_TABLES.map(async (t) => ({
          table: t,
          chains: parseIptables(await run(cmd, ['--line-numbers', '-w', '-nvxL', '-t', t])),
        })),
      ),
    [cmd],
    5000,
  );
  return (
    <>
      <div class="row">
        <Button small onClick={() => setHideEmpty(!hideEmpty)}>
          {hideEmpty ? 'Show empty chains' : 'Hide empty chains'}
        </Button>
        <Button small onClick={() => setRaw(!raw)}>
          {raw ? 'Human-readable counters' : 'Show raw counters'}
        </Button>
        <AsyncButton
          small
          onClick={() =>
            attempt(async () => {
              await run('/usr/sbin/iptables', ['-Z']);
              if (has6.data) await run('/usr/sbin/ip6tables', ['-Z']);
              data.reload();
            }, 'Counters reset')
          }
        >
          Reset counters
        </AsyncButton>
      </div>
      {has6.data && (
        <Tabs
          tabs={[
            ['4', 'IPv4 firewall'],
            ['6', 'IPv6 firewall'],
          ]}
          value={v6 ? '6' : '4'}
          onChange={(t) => setV6(t === '6')}
        />
      )}
      <ErrorBox error={data.error ?? has6.error} />
      {data.data ? (
        <div class="stack">
          {data.data.map(({ table, chains }) => {
            const known = new Set(chains.map((c) => c.name));
            const id = (chain: string) => anchor(v6 ? 'ip6' : 'ip4', table, chain);
            const shown = chains.filter((c) => !hideEmpty || c.rules.length > 0);
            return (
              <Card key={table} title={`Table: ${table}`}>
                {shown.map((c) => (
                  <IptChainView key={c.name} c={c} id={id} known={known} raw={raw} />
                ))}
                {shown.length === 0 && <p class="muted">No chains with rules.</p>}
              </Card>
            );
          })}
        </div>
      ) : (
        !data.error && <Loading lines={10} />
      )}
    </>
  );
}

export function FirewallStatus() {
  const f = useData(features);
  const [view, setView] = useState<'nft' | 'ipt'>('nft');
  const nft = f.data?.nft === true;
  const ipt = f.data?.iptables === true;
  const current = nft && view === 'nft' ? 'nft' : 'ipt';
  return (
    <Page
      title="Firewall status"
      actions={
        <AsyncButton onClick={() => attempt(restartFirewall, 'Firewall restarted')}>Restart firewall</AsyncButton>
      }
    >
      <ErrorBox error={f.error} />
      {f.data && nft && ipt && (
        <Tabs
          tabs={[
            ['nft', 'nftables'],
            ['ipt', 'iptables'],
          ]}
          value={current}
          onChange={setView}
        />
      )}
      {!f.data ? (
        !f.error && <Loading lines={10} />
      ) : current === 'nft' ? (
        <NftView onIptables={() => setView('ipt')} />
      ) : ipt ? (
        <IptablesView />
      ) : (
        <p class="muted">Neither nftables nor iptables is installed.</p>
      )}
    </Page>
  );
}
