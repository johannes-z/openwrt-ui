import type { Addin, AddinProtocol, AddinRoute } from './types';

export type AddinStatus =
  { id: string; state: 'active'; addin: Addin } | { id: string; state: 'failed'; error: string; version?: string };

export interface Installed {
  addins: AddinStatus[];
  // Why /www/ui/addins could not be listed; no add-in is loaded then.
  error?: string;
}

export interface CoreInfo {
  api: number;
  version: string;
  groups: readonly string[];
}

// Set once at startup by loadAddins, before the authenticated shell renders.
let installed: Installed = { addins: [] };

export const setInstalled = (value: Installed) => {
  installed = value;
};

export const installedAddins = (): Installed => installed;

const active = () => installed.addins.flatMap((s) => (s.state === 'active' ? [s.addin] : []));

export function addinProtocol(name: string): AddinProtocol | undefined {
  for (const a of active()) if (a.protocols && Object.hasOwn(a.protocols, name)) return a.protocols[name];
  return undefined;
}

export const addinRoutes = (): AddinRoute[] => active().flatMap((a) => a.routes ?? []);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const isOptionalLoader = (v: unknown) => v === undefined || typeof v === 'function';

function isProtocol(v: unknown): v is AddinProtocol {
  return (
    isRecord(v) &&
    typeof v.label === 'string' &&
    (v.virtual === undefined || v.virtual === true) &&
    typeof v.load === 'function'
  );
}

function isRoute(v: unknown): v is AddinRoute {
  return (
    isRecord(v) &&
    typeof v.group === 'string' &&
    typeof v.path === 'string' &&
    v.path.startsWith('/') &&
    typeof v.title === 'string' &&
    typeof v.load === 'function' &&
    isOptionalLoader(v.when)
  );
}

// Function signatures cannot be checked at runtime; the shape is, so a broken module fails here and not in a page.
function isAddin(v: unknown): v is Addin {
  return (
    isRecord(v) &&
    typeof v.id === 'string' &&
    typeof v.api === 'number' &&
    typeof v.version === 'string' &&
    (v.protocols === undefined || (isRecord(v.protocols) && Object.values(v.protocols).every(isProtocol))) &&
    (v.routes === undefined || (Array.isArray(v.routes) && v.routes.every(isRoute)))
  );
}

// Checks an imported add-in module against the running core; anything but an exact match is not loaded.
export function verifyAddin(id: string, mod: unknown, core: CoreInfo): AddinStatus {
  const addin = isRecord(mod) ? mod.default : undefined;
  if (!isAddin(addin)) return { id, state: 'failed', error: 'not an OpenWrt UI add-in (no valid default export)' };
  const fail = (error: string): AddinStatus => ({ id, state: 'failed', error, version: addin.version });
  if (addin.id !== id) return fail(`it declares the id "${addin.id}"`);
  if (addin.api !== core.api) return fail(`it uses add-in API ${addin.api}, this OpenWrt UI provides ${core.api}`);
  if (addin.version !== core.version)
    return fail(`it was built for OpenWrt UI ${addin.version}, the installed version is ${core.version}; reinstall it`);
  const stray = addin.routes?.find((r) => !core.groups.includes(r.group));
  if (stray) return fail(`its page ${stray.path} names the unknown menu group "${stray.group}"`);
  return { id, state: 'active', addin };
}
