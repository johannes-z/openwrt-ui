import { useEffect, useState } from 'preact/hooks';
import { devices, proc, type SystemInfo, systemInfo } from '../../lib/device';
import { errorText } from '../../lib/rpc';

export const INTERVAL = 3000;
export const POINTS = 100;

export interface Snapshot {
  cpu: number[];
  load: [number[], number[], number[]];
  mem: { used: number[]; cached: number[]; free: number[]; total: number };
  conntrack: { count: number[]; max: number; error?: string };
  rates: Record<string, { rx: number[]; tx: number[] }>;
  info?: SystemInfo;
  error?: string;
}

// shortcut: history lives in the browser and only covers the time a page using it was open; add a collectd/rrd backend for long-term graphs.
const snap: Snapshot = {
  cpu: [],
  load: [[], [], []],
  mem: { used: [], cached: [], free: [], total: 0 },
  conntrack: { count: [], max: 0 },
  rates: {},
};
let prevCpu: number[] | undefined;
let prevDev: { t: number; stats: Record<string, { rx: number; tx: number }> } | undefined;
let users = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

const push = (arr: number[], v: number) => {
  arr.push(v);
  if (arr.length > POINTS) arr.shift();
};

async function sample() {
  const [info, devs, stat, ct] = await Promise.all([
    systemInfo(),
    devices(),
    proc('/proc/stat'),
    proc('/proc/sys/net/netfilter/nf_conntrack_count', '/proc/sys/net/netfilter/nf_conntrack_max').catch(
      (e: unknown) => (e instanceof Error ? e : new Error(String(e))),
    ),
  ]);
  snap.info = info;
  const cpu = (stat.split('\n')[0] ?? '').trim().split(/\s+/).slice(1).map(Number);
  if (prevCpu) {
    const d = cpu.map((v, i) => v - (prevCpu?.[i] ?? 0));
    const total = d.reduce((a, b) => a + b, 0);
    const idle = (d[3] ?? 0) + (d[4] ?? 0);
    push(snap.cpu, total > 0 ? ((total - idle) / total) * 100 : 0);
  }
  prevCpu = cpu;
  info.load.forEach((l, i) => push(snap.load[i as 0 | 1 | 2], l / 65536));
  const m = info.memory;
  const cached = (m.cached ?? 0) + m.buffered;
  snap.mem.total = m.total;
  push(snap.mem.used, m.total - m.free - cached);
  push(snap.mem.cached, cached);
  push(snap.mem.free, m.free);
  if (ct instanceof Error) snap.conntrack.error = ct.message;
  else {
    const [count = 0, max = 0] = ct.trim().split('\n').map(Number);
    push(snap.conntrack.count, count);
    snap.conntrack.max = max;
    snap.conntrack.error = undefined;
  }
  const now = Date.now();
  const stats: Record<string, { rx: number; tx: number }> = {};
  for (const [name, d] of Object.entries(devs)) {
    if (!d.statistics || name === 'lo') continue;
    stats[name] = { rx: d.statistics.rx_bytes, tx: d.statistics.tx_bytes };
    const prev = prevDev?.stats[name];
    if (prev && prevDev) {
      const dt = (now - prevDev.t) / 1000;
      const r = (snap.rates[name] ??= { rx: [], tx: [] });
      push(r.rx, Math.max(0, (stats[name].rx - prev.rx) / dt));
      push(r.tx, Math.max(0, (stats[name].tx - prev.tx) / dt));
    }
  }
  prevDev = { t: now, stats };
}

let inflight = false;

function loop() {
  inflight = true;
  sample()
    .then(
      () => (snap.error = undefined),
      (e: unknown) => (snap.error = errorText(e)),
    )
    .finally(() => {
      inflight = false;
      listeners.forEach((l) => l());
      if (users > 0) timer = setTimeout(loop, INTERVAL);
    });
}

export function useSampler(): Snapshot {
  const [, setVersion] = useState(0);
  useEffect(() => {
    const l = () => setVersion((v) => v + 1);
    listeners.add(l);
    if (users++ === 0 && !inflight) loop();
    return () => {
      listeners.delete(l);
      if (--users === 0) clearTimeout(timer);
    };
  }, []);
  return snap;
}
