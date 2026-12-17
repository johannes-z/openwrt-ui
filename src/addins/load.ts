import { nav } from '../app/routes';
import { call, errorText, RpcError, SessionExpiredError, UBUS_NOT_FOUND } from '../lib/rpc';
import { notify } from '../ui/toast';
import { type AddinStatus, type Installed, setInstalled, verifyAddin } from './registry';
import { ADDIN_API } from './types';

const ADDIN_DIR = '/www/ui/addins';
const ADDIN_ID = /^[a-z0-9-]+$/;

const CORE = { api: ADDIN_API, version: __OWUI_VERSION__, groups: nav.map((g) => g.title) };

// In development the add-in sources are served by Vite, with HMR, instead of a built copy.
const moduleUrl = (id: string) => (import.meta.env.DEV ? `/addins/${id}/src/index.ts` : `./addins/${id}/index.js`);

async function installedDirs(): Promise<string[]> {
  try {
    const r = await call<{ entries?: { name: string; type: string }[] }>('file', 'list', { path: ADDIN_DIR });
    return (r.entries ?? [])
      .filter((e) => e.type === 'directory')
      .map((e) => e.name)
      .sort();
  } catch (e) {
    if (e instanceof RpcError && e.code === UBUS_NOT_FOUND) return [];
    throw e;
  }
}

async function importAddin(id: string): Promise<AddinStatus> {
  if (!ADDIN_ID.test(id)) return { id, state: 'failed', error: 'its directory name is not a valid add-in id' };
  try {
    const url = moduleUrl(id);
    return verifyAddin(id, await import(/* @vite-ignore */ url), CORE);
  } catch (e) {
    return { id, state: 'failed', error: `it could not be loaded: ${errorText(e)}` };
  }
}

async function discover(): Promise<Installed> {
  try {
    return { addins: await Promise.all((await installedDirs()).map(importAddin)) };
  } catch (e) {
    // An ended session is retried after logging in again; App keeps waiting until then.
    if (e instanceof SessionExpiredError) throw e;
    return { addins: [], error: errorText(e) };
  }
}

// One file.list plus one import per installed add-in; failures are reported and the add-in is skipped.
export async function loadAddins() {
  const found = await discover();
  setInstalled(found);
  if (found.error) notify.error(`Could not list the installed add-ins: ${found.error}`);
  for (const a of found.addins) if (a.state === 'failed') notify.error(`Add-in "${a.id}" was not loaded: ${a.error}`);
}
