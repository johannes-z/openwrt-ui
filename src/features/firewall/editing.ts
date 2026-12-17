// Kept free of UI code so the editors' validation and option mapping can be unit tested.
import { isMac } from '../../lib/net';
import { opt, type Options, type Section } from '../../lib/uci';
import { isIpmask, isPortList, isUinteger } from './fields';

export type Errors = Record<string, string | false | undefined>;

export const hasErrors = (e: Errors) => Object.values(e).some(Boolean);

// forwards.js validate_opt_family: the internal address has to fit the chosen family.
export function forwardFamilyError(family: string, destIp: string) {
  const v6 = destIp.includes(':');
  const ok =
    family === '' ||
    (family === 'any' && destIp === '') ||
    (family === 'ipv6' && (v6 || destIp === '')) ||
    (family === 'ipv4' && !v6);
  return !ok && 'Address family and internal IP address must match';
}

// snats.js validate_opt_family: source, destination and rewrite address must all fit the family.
export function natFamilyError(family: string, src: string, dest: string, snat: string, target: string) {
  const v6 = (a: string) => a.includes(':');
  const fits = (want6: boolean) =>
    (want6 ? v6(src) || src === '' : !v6(src)) &&
    (want6 ? v6(dest) || dest === '' : !v6(dest)) &&
    ((target === 'SNAT' && v6(snat) === want6 && snat !== '') || snat === '');
  const ok = family === 'ipv6' ? fits(true) : family === 'ipv4' ? fits(false) : fits(true) || fits(false);
  return !ok && 'Address family, source, destination and rewrite address must match';
}

// fw4 masquerades nat sections that have no target.
export const natTarget = (target: string | undefined) => (target || 'MASQUERADE').toUpperCase();

// Rewrite options only SNAT uses; unknown targets such as NPT keep theirs.
export function natTargetOptions(draft: Options): Options {
  const raw = typeof draft.target === 'string' ? draft.target : '';
  const target = natTarget(raw);
  return {
    ...draft,
    target: raw || 'MASQUERADE',
    ...(target === 'MASQUERADE' || target === 'ACCEPT' ? { snat_ip: '', snat_port: '' } : {}),
  };
}

export function natActionText(s: Section): string {
  const raw = opt(s, 'target');
  const target = natTarget(raw);
  if (target === 'SNAT') {
    const port = opt(s, 'snat_port');
    return `SNAT to ${opt(s, 'snat_ip') ?? 'same address'}${port ? ` port ${port}` : ''}`;
  }
  return raw ? target : `${target} (default)`;
}

export type Action = 'ACCEPT' | 'REJECT' | 'DROP' | 'NOTRACK' | 'HELPER' | 'MARK_SET' | 'MARK_XOR' | 'DSCP' | 'COUNT';

export const ACTIONS: [Action, string, 'ok' | 'warn' | 'bad' | 'info'][] = [
  ['ACCEPT', 'Accept', 'ok'],
  ['REJECT', 'Reject', 'warn'],
  ['DROP', 'Drop', 'bad'],
  ['NOTRACK', "Don't track", 'info'],
  ['HELPER', 'Assign helper', 'info'],
  ['MARK_SET', 'Set mark', 'info'],
  ['MARK_XOR', 'XOR mark', 'info'],
  ['DSCP', 'DSCP class', 'info'],
  ['COUNT', 'Count only (no action)', 'info'],
];

// fw4 gives a rule without target no verdict; LuCI would silently save ACCEPT, so the editor keeps "Count only" for such rules.
export function actionChoices(original: Action) {
  return ACTIONS.filter(([a]) => a !== 'COUNT' || original === 'COUNT');
}

// rules.js stores both mark actions as target MARK and tells them apart by set_mark.
export function ruleAction(o: Options): Action {
  if (typeof o.target !== 'string' || o.target === '') return 'COUNT';
  const t = o.target.toUpperCase();
  if (t === 'MARK') return o.set_mark ? 'MARK_SET' : 'MARK_XOR';
  return ACTIONS.find(([a]) => a === t)?.[0] ?? 'ACCEPT';
}

// Options to store for an action: the target, and only the parameter that action uses.
export function actionOptions(draft: Options, action: Action): Options {
  return {
    ...draft,
    target: action === 'MARK_SET' || action === 'MARK_XOR' ? 'MARK' : action === 'COUNT' ? '' : action,
    set_helper: action === 'HELPER' ? (draft.set_helper ?? '') : '',
    set_mark: action === 'MARK_SET' ? (draft.set_mark ?? '') : '',
    set_xmark: action === 'MARK_XOR' ? (draft.set_xmark ?? '') : '',
    set_dscp: action === 'DSCP' ? (draft.set_dscp ?? '') : '',
  };
}

const MATCH_TYPES = ['ip', 'port', 'mac', 'net', 'set'];

// ipsets.js: direction_datatype with an optional src_/dest_ prefix; "set" exists on fw3 only.
export function matchChoices(fw4: boolean): string[] {
  const types = MATCH_TYPES.filter((t) => !fw4 || t !== 'set');
  return [...types, ...types.map((t) => `src_${t}`), ...types.map((t) => `dest_${t}`)];
}

const isSetName = (v: string) => /^[a-zA-Z_.][a-zA-Z0-9/_.-]*$/.test(v);

export function ipsetErrors(o: Options, fw4: boolean): Errors {
  const s = (k: string) => (typeof o[k] === 'string' ? o[k] : Array.isArray(o[k]) ? o[k].join(' ') : '');
  const l = (k: string) => (Array.isArray(o[k]) ? o[k] : s(k).split(/\s+/).filter(Boolean));
  const external = !fw4 && s('external') !== '';
  const match = l('match');
  const bitmap = !fw4 && s('storage') === 'bitmap';
  return {
    name: fw4
      ? !isSetName(s('name')) && 'Invalid set name'
      : !external && s('name') === '' && 'Name or external set required',
    match: !match.length
      ? 'At least one packet field to match is required'
      : match.some((m) => !matchChoices(fw4).includes(m)) && 'Unknown packet field',
    entry: l('entry').some((v) => !isIpmask(v) && !isMac(v)) && 'Entries are IP addresses, networks or MAC addresses',
    maxelem: s('maxelem') !== '' && !(isUinteger(s('maxelem')) && Number(s('maxelem')) <= 65535) && 'Up to 65535',
    timeout:
      s('timeout') !== '' && !(isUinteger(s('timeout')) && Number(s('timeout')) <= 2147483) && 'Seconds, up to 2147483',
    storage: bitmap && !['', 'ipv4'].includes(s('family')) && 'bitmap is IPv4 only',
    iprange: s('iprange') !== '' && !isIpmask(s('iprange')) && 'Address or network',
    portrange: s('portrange') !== '' && !isPortList(s('portrange'), { neg: true }) && 'fromport-toport',
    netmask:
      s('netmask') !== '' &&
      !(isUinteger(s('netmask')) && Number(s('netmask')) <= (s('family') === 'ipv6' ? 128 : 32)) &&
      'Prefix length',
    hashsize: s('hashsize') !== '' && !isUinteger(s('hashsize')) && 'Whole number expected',
  };
}

// The upload's name inside /etc/luci-uploads; names of only dots would address the directory or its parent.
export function uploadName(name: string): string | undefined {
  const safe = name.replace(/[^\w.-]/g, '_');
  return /^\.*$/.test(safe) ? undefined : safe;
}
