import { call, RpcError, UBUS_NO_DATA } from './rpc';
import type { Change } from './uci-script';

export type UciValue = string | string[];

export interface Section {
  '.name': string;
  '.type': string;
  '.anonymous': boolean;
  '.index': number;
  [option: string]: UciValue | boolean | number;
}

// A section's editable options; meta keys (".name" etc.) are excluded.
export type Options = Record<string, UciValue>;

export function opt(s: Section | undefined, name: string): string | undefined {
  const v = s?.[name];
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return v.join(' ');
  return undefined;
}

export function list(s: Section | undefined, name: string): string[] {
  const v = s?.[name];
  if (Array.isArray(v)) return v;
  if (typeof v === 'string') return v.split(/\s+/).filter(Boolean);
  return [];
}

export function bool(s: Section | undefined, name: string, dflt = false): boolean {
  const v = opt(s, name);
  if (v === undefined) return dflt;
  return ['1', 'on', 'true', 'yes', 'enabled'].includes(v);
}

export function options(s: Section): Options {
  const out: Options = {};
  for (const [k, v] of Object.entries(s)) {
    if (k.startsWith('.')) continue;
    if (typeof v === 'string' || Array.isArray(v)) out[k] = v;
  }
  return out;
}

type Listener = () => void;
const listeners = new Set<Listener>();
const cache = new Map<string, Promise<Section[]>>();
let changeCount = 0;

export function subscribe(fn: Listener) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function pendingCount() {
  return changeCount;
}

function emit() {
  for (const fn of listeners) fn();
}

export function load(config: string): Promise<Section[]> {
  let p = cache.get(config);
  if (!p) {
    p = call<{ values: Record<string, Section> }>('uci', 'get', { config })
      .then((r) => Object.values(r.values).sort((a, b) => a['.index'] - b['.index']))
      .catch((e: unknown) => {
        cache.delete(config);
        throw e;
      });
    cache.set(config, p);
  }
  return p;
}

async function changed(configs: string[]) {
  for (const c of configs) cache.delete(c);
  await refreshChanges();
}

export async function refreshChanges() {
  const all = await changes();
  changeCount = Object.values(all).reduce((n, l) => n + l.length, 0);
  emit();
}

export async function changes(): Promise<Record<string, Change[]>> {
  return (await call<{ changes?: Record<string, Change[]> }>('uci', 'changes', {})).changes ?? {};
}

// Stages option values; `null` deletes the option. Empty lists are deleted too.
export async function set(config: string, section: string, values: Record<string, UciValue | null>) {
  const put: Options = {};
  const del: string[] = [];
  for (const [k, v] of Object.entries(values)) {
    if (v === null || v === '' || (Array.isArray(v) && v.length === 0)) del.push(k);
    else put[k] = v;
  }
  const ops: Promise<unknown>[] = [];
  if (Object.keys(put).length) ops.push(call('uci', 'set', { config, section, values: put }));
  if (del.length) ops.push(call('uci', 'delete', { config, section, options: del }).catch(ignoreMissing));
  await Promise.all(ops);
  await changed([config]);
}

export async function add(config: string, type: string, values: Options = {}, name?: string): Promise<string> {
  const r = await call<{ section: string }>('uci', 'add', { config, type, name, values });
  await changed([config]);
  return r.section;
}

export async function remove(config: string, section: string) {
  await call('uci', 'delete', { config, section });
  await changed([config]);
}

export async function reorder(config: string, sections: string[]) {
  await call('uci', 'order', { config, sections });
  await changed([config]);
}

export async function revert(configs: string[]) {
  await Promise.all(configs.map((config) => call('uci', 'revert', { config })));
  await changed(configs);
}

// Saves only options that differ from `before`, so untouched values don't produce change entries.
export async function saveDiff(config: string, section: string, before: Options, after: Options) {
  const delta: Record<string, UciValue | null> = {};
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const norm = (v: UciValue | undefined) => (v === '' || (Array.isArray(v) && v.length === 0) ? undefined : v);
  for (const k of keys) {
    const a = norm(before[k]);
    const b = norm(after[k]);
    if (JSON.stringify(a) === JSON.stringify(b)) continue;
    delta[k] = b ?? null;
  }
  if (Object.keys(delta).length) await set(config, section, delta);
}

function ignoreMissing(e: unknown) {
  if (e instanceof RpcError && e.code === UBUS_NO_DATA) return;
  throw e;
}

export type ApplyResult = { ok: true } | { ok: false; reason: string };

// Mirrors LuCI: apply with rollback, then confirm from the browser; an unreachable device rolls back by itself.
export async function apply(rollback: boolean, timeout = 30): Promise<ApplyResult> {
  await call('uci', 'apply', rollback ? { rollback: true, timeout } : {});
  if (!rollback) return settle();
  const deadline = Date.now() + timeout * 1000;
  await sleep(1500);
  while (Date.now() < deadline) {
    try {
      await call('uci', 'confirm', {});
      return settle();
    } catch (e) {
      if (e instanceof RpcError) return { ok: false, reason: e.message };
      await sleep(1000);
    }
  }
  return { ok: false, reason: `Device unreachable for ${timeout}s, configuration rolled back` };
}

async function settle(): Promise<ApplyResult> {
  await resync();
  return { ok: true };
}

// Drops every cached config and reloads the staged changes, e.g. after a new session lost the old one's changes.
export async function resync() {
  cache.clear();
  await refreshChanges();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
