// In-memory model of rpcd's uci object: committed files on disk plus a per-session delta, like /tmp/.uci.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { anonymousName, type MockSection, parse, serialize } from './uci-format.ts';

export type Change = [string, string, ...string[]];

export class UbusError extends Error {
  constructor(
    readonly code: number,
    message = '',
  ) {
    super(message);
  }
}

export const NOT_FOUND = 4;
export const NO_DATA = 5;
export const INVALID_ARGUMENT = 2;

const clone = (c: MockSection[]): MockSection[] => structuredClone(c);

export class UciStore {
  private committed = new Map<string, MockSection[]>();
  private deltas = new Map<string, Change[]>();
  private rollback?: { snapshot: Map<string, MockSection[]>; timer: ReturnType<typeof setTimeout> };
  private counter = 0;

  constructor(
    private dir: string,
    private onApply: (configs: string[]) => void,
  ) {
    mkdirSync(dir, { recursive: true });
    for (const f of readdirSync(dir)) this.committed.set(f, parse(readFileSync(join(dir, f), 'utf8')));
  }

  configs() {
    return [...this.committed.keys()].sort();
  }

  // The committed state; used by the simulated runtime, which only sees applied configuration.
  live(config: string): MockSection[] {
    return this.committed.get(config) ?? [];
  }

  view(config: string): MockSection[] {
    const base = this.committed.get(config);
    if (!base) throw new UbusError(NOT_FOUND, `config ${config} not found`);
    const cfg = clone(base);
    for (const ch of this.deltas.get(config) ?? []) applyChange(cfg, ch);
    return cfg;
  }

  get(config: string, section?: string, option?: string) {
    const cfg = this.view(config);
    const dump = (s: MockSection, i: number) => ({
      '.anonymous': s.anonymous,
      '.type': s.type,
      '.name': s.name,
      '.index': i,
      ...s.options,
    });
    if (!section) return { values: Object.fromEntries(cfg.map((s, i) => [s.name, dump(s, i)])) };
    const idx = cfg.findIndex((s) => s.name === section);
    const s = cfg[idx];
    if (!s) throw new UbusError(NOT_FOUND);
    if (!option) return { values: dump(s, idx) };
    const v = s.options[option];
    if (v === undefined) throw new UbusError(NOT_FOUND);
    return { value: v };
  }

  private push(config: string, ch: Change) {
    const cfg = this.view(config);
    applyChange(cfg, ch);
    this.deltas.set(config, [...(this.deltas.get(config) ?? []), ch]);
  }

  private section(config: string, name: string) {
    const s = this.view(config).find((x) => x.name === name);
    if (!s) throw new UbusError(NOT_FOUND, `${config}.${name} not found`);
    return s;
  }

  set(config: string, section: string, values: Record<string, unknown>) {
    const s = this.section(config, section);
    for (const [k, v] of Object.entries(values)) {
      if (Array.isArray(v)) {
        if (s.options[k] !== undefined) this.push(config, ['remove', section, k]);
        for (const item of v) this.push(config, ['list-add', section, k, String(item)]);
      } else if (v === '' || v === null) {
        if (s.options[k] !== undefined) this.push(config, ['remove', section, k]);
      } else if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
        this.push(config, ['set', section, k, String(v)]);
      } else throw new UbusError(INVALID_ARGUMENT, `unsupported value for ${k}`);
    }
  }

  add(config: string, type: string, name: string | undefined, values: Record<string, unknown>) {
    if (name && this.view(config).some((s) => s.name === name)) throw new UbusError(INVALID_ARGUMENT, 'section exists');
    const sec = name ?? anonymousName(0x80 + (this.counter++ % 0x7f), `${type}${Date.now()}`);
    this.push(config, name ? ['set', sec, type] : ['add', sec, type]);
    this.set(config, sec, values);
    return { section: sec };
  }

  delete(config: string, section: string, opts?: string[]) {
    this.section(config, section);
    if (!opts) return this.push(config, ['remove', section]);
    const s = this.section(config, section);
    for (const o of opts) if (s.options[o] !== undefined) this.push(config, ['remove', section, o]);
  }

  rename(config: string, section: string, name: string) {
    this.section(config, section);
    this.push(config, ['rename', section, name]);
  }

  order(config: string, sections: string[]) {
    sections.forEach((s, i) => this.push(config, ['order', s, String(i)]));
  }

  changes(config?: string) {
    const out: Record<string, Change[]> = {};
    for (const [c, d] of this.deltas) if (d.length && (!config || c === config)) out[c] = d;
    return { changes: out };
  }

  // A direct write of /etc/config/<name> through rpcd's file.write; staged changes stay as they are.
  writeConfig(name: string, text: string) {
    writeFileSync(join(this.dir, name), text);
    this.committed.set(name, parse(text));
  }

  revert(config: string) {
    this.deltas.delete(config);
  }

  commit(config: string) {
    const cfg = this.view(config);
    this.committed.set(config, cfg);
    this.deltas.delete(config);
    writeFileSync(join(this.dir, config), serialize(cfg));
  }

  apply(rollback: boolean, timeout: number) {
    if (this.rollback) throw new UbusError(INVALID_ARGUMENT, 'rollback pending');
    const configs = [...this.deltas.keys()];
    const snapshot = new Map(configs.map((c) => [c, clone(this.committed.get(c) ?? [])]));
    for (const c of configs) this.commit(c);
    this.onApply(configs);
    if (rollback) {
      const timer = setTimeout(() => {
        for (const [c, s] of snapshot) {
          this.committed.set(c, s);
          writeFileSync(join(this.dir, c), serialize(s));
        }
        this.rollback = undefined;
        this.onApply([...snapshot.keys()]);
        console.log('[mock] apply not confirmed, configuration rolled back');
      }, timeout * 1000);
      this.rollback = { snapshot, timer };
    }
  }

  confirm() {
    if (!this.rollback) throw new UbusError(NO_DATA);
    clearTimeout(this.rollback.timer);
    this.rollback = undefined;
  }

  // Like `sysupgrade -r`: overwrites the given config files and drops all staged changes.
  restore(files: Map<string, string>) {
    if (this.rollback) clearTimeout(this.rollback.timer);
    this.rollback = undefined;
    this.deltas.clear();
    for (const [name, text] of files) {
      writeFileSync(join(this.dir, name), text);
      this.committed.set(name, parse(text));
    }
    this.onApply([...files.keys()]);
  }

  static exists(dir: string) {
    return existsSync(dir) && readdirSync(dir).length > 0;
  }
}

function applyChange(cfg: MockSection[], [op, sec, a, b]: Change) {
  const idx = cfg.findIndex((s) => s.name === sec);
  const s = cfg[idx];
  switch (op) {
    case 'add':
      cfg.push({ name: sec, type: a ?? '', anonymous: true, options: {} });
      return;
    case 'set':
      if (b === undefined) {
        if (s) s.type = a ?? s.type;
        else cfg.push({ name: sec, type: a ?? '', anonymous: false, options: {} });
      } else if (s && a) s.options[a] = b;
      return;
    case 'remove':
      if (a === undefined) {
        if (idx >= 0) cfg.splice(idx, 1);
      } else if (s) delete s.options[a];
      return;
    case 'list-add':
      if (s && a) {
        const prev = s.options[a];
        s.options[a] = [...(Array.isArray(prev) ? prev : prev ? [prev] : []), b ?? ''];
      }
      return;
    case 'list-del':
      if (s && a) {
        const prev = s.options[a];
        if (Array.isArray(prev)) s.options[a] = prev.filter((x) => x !== b);
      }
      return;
    case 'rename':
      if (s && a && b === undefined) {
        s.name = a;
        s.anonymous = false;
      } else if (s && a && b) {
        const v = s.options[a];
        delete s.options[a];
        if (v !== undefined) s.options[b] = v;
      }
      return;
    case 'order':
      if (s && a !== undefined) {
        cfg.splice(idx, 1);
        cfg.splice(Number(a), 0, s);
      }
      return;
  }
}
