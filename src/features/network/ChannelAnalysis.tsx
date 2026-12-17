import { useRef, useState } from 'preact/hooks';
import { useConfigs, useData } from '../../lib/hooks';
import { opt } from '../../lib/uci';
import { iwinfo } from '../../lib/wifi';
import { Button, Card, ErrorBox, Loading, Page, Table, Tabs } from '../../ui/kit';
import { SignalBars } from '../../ui/SignalBars';
import * as api from './wireless/api';
import { type Axis, channelAxis, colorOf } from './wireless/channels';
import { BAND_LABEL, htmodeMhz, occupancy } from './wireless/model';
import type { ScanResult } from './wireless/types';

interface Row {
  bssid: string;
  ssid?: string;
  signal: number;
  channel: number;
  width: string;
  mode: string;
  centers: number[];
  span: number;
  stale: boolean;
  local?: boolean;
}

export function ChannelAnalysis() {
  const cfg = useConfigs('wireless');
  const radios = (cfg.data?.wireless ?? []).filter((s) => s['.type'] === 'wifi-device').map((s) => s['.name']);
  const freqs = useData(
    async () => Object.fromEntries(await Promise.all(radios.map(async (r) => [r, await api.freqlist(r)] as const))),
    [radios.join()],
  );
  const tabs = radios.flatMap((r) => {
    const bands = [...new Set((freqs.data?.[r] ?? []).map((f) => f.band).filter((b): b is number => b !== undefined))];
    return bands.map((b): [string, string] => [`${r}:${b}`, `${r} (${BAND_LABEL[`${b}g`] ?? `${b} GHz`})`]);
  });
  const [tab, setTab] = useState<string>();
  const current = tab && tabs.some(([t]) => t === tab) ? tab : tabs[0]?.[0];
  const [radio = '', band = '2'] = current?.split(':') ?? [];
  const channels = (freqs.data?.[radio] ?? []).filter((f) => String(f.band) === band).map((f) => f.channel);
  return (
    <Page title="Channel analysis">
      <ErrorBox error={cfg.error ?? freqs.error} />
      {!freqs.data && <Loading lines={6} />}
      {freqs.data && tabs.length === 0 && (
        <Card>
          <p class="muted">No wireless radios report supported channels.</p>
        </Card>
      )}
      {current && (
        <>
          <Tabs value={current} onChange={setTab} tabs={tabs} />
          <BandView
            key={current}
            radio={radio}
            band={Number(band)}
            channels={channels}
            radioBand={opt(
              cfg.data?.wireless.find((s) => s['.name'] === radio),
              'band',
            )}
          />
        </>
      )}
    </Page>
  );
}

function BandView(props: { radio: string; band: number; channels: number[]; radioBand?: string }) {
  const seen = useRef(new Map<string, Row>());
  const res = useData(async () => {
    const [scan, local] = await Promise.all([api.scan(props.radio), iwinfo(props.radio)]);
    for (const r of seen.current.values()) r.stale = true;
    for (const r of scan.filter((x: ScanResult) => x.band === props.band)) {
      const o = occupancy(r);
      seen.current.set(r.bssid, {
        bssid: r.bssid,
        ssid: r.ssid,
        signal: r.signal,
        channel: r.channel,
        width: o.width,
        mode: r.mode ?? '',
        centers: o.centers,
        span: o.span,
        stale: false,
      });
    }
    const rows = [...seen.current.values()];
    if (
      local?.bssid &&
      local.bssid !== '00:00:00:00:00:00' &&
      local.channel &&
      local.center_chan1 &&
      props.radioBand === `${props.band}g`
    ) {
      const mhz = htmodeMhz(local.htmode ?? '');
      rows.unshift({
        bssid: local.bssid,
        ssid: 'Local interface',
        signal: -10,
        channel: local.channel,
        width: `${mhz} MHz`,
        mode: local.mode ?? '',
        centers: local.center_chan2 ? [local.center_chan1, local.center_chan2] : [local.center_chan1],
        span: local.center_chan2 ? 8 : mhz / 10,
        stale: false,
        local: true,
      });
    }
    return rows;
  }, [props.radio, props.band]);
  const axis = channelAxis(props.channels, props.band);
  const rows = (res.data ?? []).filter((r) => axis.pos.has(r.channel));
  return (
    <Card
      actions={
        <Button small onClick={res.reload}>
          Refresh channels
        </Button>
      }
    >
      <ErrorBox error={res.error} />
      <Graph axis={axis} rows={rows} />
      {res.status === 'loading' ? (
        <Loading lines={4} />
      ) : (
        <Table
          rows={rows}
          rowKey={(r) => r.bssid}
          rowClass={(r) => (r.stale ? 'disabled' : '')}
          initialSort="ch"
          empty="No networks found on this band."
          columns={[
            { key: 'sig', label: 'Signal', render: (r) => <SignalBars dbm={r.signal} />, sort: (r) => -r.signal },
            {
              key: 'ssid',
              label: 'SSID',
              render: (r) => (
                <span class="row nowrap">
                  <i class="swatch" style={{ background: colorOf(r.bssid) }} />
                  {r.ssid ?? <em class="muted">hidden</em>}
                </span>
              ),
              sort: (r) => r.ssid ?? '',
            },
            { key: 'ch', label: 'Channel', render: (r) => r.channel, sort: (r) => r.channel },
            { key: 'width', label: 'Channel width', render: (r) => r.width },
            { key: 'mode', label: 'Mode', render: (r) => r.mode },
            { key: 'bssid', label: 'BSSID', render: (r) => <code>{r.bssid}</code> },
          ]}
        />
      )}
    </Card>
  );
}

const H = 300;

function Graph(props: { axis: Axis; rows: Row[] }) {
  const { axis } = props;
  const W = 1000;
  const col = W / Math.max(1, axis.columns);
  // -10 dBm reaches the top, -100 dBm the bottom.
  const y = (dbm: number) => Math.min(H, Math.max(0, ((-dbm - 10) / 90) * H));
  return (
    <svg class="channel-graph" viewBox={`0 0 ${W} ${H + 24}`} role="img" aria-label="Channel occupancy">
      <rect width={W} height={H} class="cg-bg" />
      {[-30, -50, -70, -90].map((d) => (
        <g key={d}>
          <line x1={0} x2={W} y1={y(d)} y2={y(d)} class="cg-grid" />
          <text x={4} y={y(d) - 3} class="cg-label">
            {d} dBm
          </text>
        </g>
      ))}
      {axis.labels.map((l) => (
        <g key={l.text}>
          <line x1={l.x * col} x2={l.x * col} y1={0} y2={H} class="cg-grid" />
          <text x={l.x * col} y={H + 16} class="cg-label" text-anchor="middle">
            {l.text}
          </text>
        </g>
      ))}
      {axis.gaps.map((g) => (
        <line key={g} x1={g * col} x2={g * col} y1={0} y2={H} class="cg-gap" />
      ))}
      {[...props.rows]
        .sort((a, b) => a.signal - b.signal)
        .map((r) => {
          const color = colorOf(r.bssid);
          const top = y(r.signal);
          return (
            <g key={r.bssid} opacity={r.stale ? 0.5 : 1}>
              {r.centers.map((c) => {
                const x = axis.pos.get(c);
                if (x === undefined) return null;
                const pts = [
                  [(x - r.span) * col, H],
                  [(x - r.span + 1) * col, top],
                  [(x + r.span - 1) * col, top],
                  [(x + r.span) * col, H],
                ]
                  .map((p) => p.join(','))
                  .join(' ');
                return (
                  <polygon key={c} points={pts} fill={color} fill-opacity={0.2} stroke={color} stroke-width={1.5} />
                );
              })}
              <text
                x={((axis.pos.get(r.centers[0] ?? r.channel) ?? 0) - r.span + 1) * col}
                y={Math.max(14, top - 4)}
                fill={color}
                class="cg-ssid"
              >
                {r.ssid ?? r.bssid}
              </text>
            </g>
          );
        })}
    </svg>
  );
}
