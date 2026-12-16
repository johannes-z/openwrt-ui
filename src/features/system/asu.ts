// Attended sysupgrade: an ASU server (the same one LuCI uses) builds a firmware image with this router's packages.

export const DEFAULT_SERVER = 'https://sysupgrade.openwrt.org';
const POLL_MS = 5000;
const EFI_TARGETS = ['armsr', 'loongarch', 'x86'];

interface PackageChange {
  source: string;
  target?: string;
  revision: number;
}

export interface Overview {
  latest: string[];
  branches: Record<string, { package_changes?: PackageChange[] } | undefined>;
}

export interface Image {
  name: string;
  type: string;
  filesystem?: string;
  sha256: string;
}

export interface BuildRequest {
  profile: string;
  target: string;
  version: string;
  packages: string[];
  diff_packages: true;
  filesystem?: string;
  rootfs_size_mb?: number;
  client: string;
}

interface BuildResponse {
  request_hash?: string;
  queue_position?: number;
  imagebuilder_status?: string;
  detail?: unknown;
  stderr?: string;
  bin_dir?: string;
  images?: Image[];
  version_number?: string;
  version_code?: string;
}

export interface BuildResult {
  bin_dir: string;
  images: Image[];
  version: string;
}

export class BuildError extends Error {
  constructor(
    message: string,
    readonly log?: string,
  ) {
    super(message);
  }
}

export const branchOf = (version: string) =>
  version
    .replace(/-SNAPSHOT$/, '')
    .split('.')
    .slice(0, 2)
    .join('.');

// r28427-6df0e3d02a -> 28427
export const revisionNumber = (revision: string) => Number.parseInt(revision.slice(1).split('-')[0] ?? '', 10);

// 25.12.0-rc5 sorts before 25.12.0, which sorts before 25.12.1.
function versionKey(v: string): number[] {
  const [main = '', pre] = v.split('-', 2);
  const [a = 0, b = 0, c = 0] = main.split('.').map(Number);
  return [a, b, c, pre ? Number(/\d+/.exec(pre)?.[0] ?? 0) : Number.MAX_SAFE_INTEGER];
}

export function compareVersions(a: string, b: string): number {
  const ka = versionKey(a);
  const kb = versionKey(b);
  for (let i = 0; i < ka.length; i++) {
    const d = (ka[i] ?? 0) - (kb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

// Snapshots are rebuilt from the latest revision instead, so they never get a newer release offered.
export function newerReleases(current: string, latest: string[]): string[] {
  if (current.includes('SNAPSHOT')) return [];
  return latest
    .filter((v) => !v.includes('SNAPSHOT') && compareVersions(v, current) > 0)
    .sort((a, b) => compareVersions(b, a));
}

const field = (block: string, key: string) =>
  block
    .split('\n')
    .find((l) => l.startsWith(key))
    ?.slice(key.length)
    .trim();

// Library packages carry their ABI version in the name (libubox20240329); the server expects the plain name.
const withoutAbi = (name: string, abi: string | undefined) =>
  abi && name.endsWith(abi) ? name.slice(0, -abi.length) : name;

// Like rpcd's rpc-sys packagelist: installed packages listed in apk's world file, which holds the explicitly requested ones.
export function apkTopLevel(installed: string, world: string): string[] {
  const wanted = new Set(world.split('\n').map((l) => (l.split(/[@~<>=]/)[0] ?? '').trim()));
  wanted.delete('');
  return installed
    .split(/\n\n+/)
    .flatMap((block) => {
      const name = field(block, 'P:');
      if (!name) return [];
      const base = withoutAbi(name, /openwrt:abiversion=(\S+)/.exec(field(block, 'g:') ?? '')?.[1]);
      return wanted.has(name) || wanted.has(base) ? [base] : [];
    })
    .sort();
}

// opkg marks explicitly installed packages, including those in the flashed image, as "user installed".
export function opkgTopLevel(status: string): string[] {
  return status
    .split(/\n\n+/)
    .flatMap((block) => {
      const name = field(block, 'Package:');
      if (!name || !/\buser\b/.test(field(block, 'Status:') ?? '')) return [];
      return [withoutAbi(name, field(block, 'ABIVersion:'))];
    })
    .sort();
}

// Packages renamed or dropped by the target version, as the server announces them per branch.
export function applyPackageChanges(packages: string[], changes: PackageChange[], targetRevision: number): string[] {
  return packages.flatMap((p) => {
    const change = changes.find((c) => c.source === p && c.revision <= targetRevision);
    if (!change) return [p];
    return change.target ? [change.target] : [];
  });
}

export const isEfiTarget = (target: string) => EFI_TARGETS.some((t) => target.startsWith(`${t}/`));

export function selectImage(images: Image[], filesystem: string | undefined, target: string, efi: boolean) {
  const types = isEfiTarget(target) ? [efi ? 'combined-efi' : 'combined'] : ['sysupgrade', 'combined'];
  return images.find((i) => i.filesystem === filesystem && types.includes(i.type));
}

export const imageUrl = (server: string, result: BuildResult, image: Image) =>
  `${server}/store/${result.bin_dir}/${image.name}`;

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

export const overview = (server: string) => getJson<Overview>(`${server}/api/v1/overview`);

export async function revision(server: string, version: string, target: string): Promise<number> {
  const r = await getJson<{ revision: string }>(`${server}/api/v1/revision/${version}/${target}`);
  return revisionNumber(r.revision);
}

export function progressText(r: BuildResponse): string {
  if (r.queue_position !== undefined) return `Queued, position ${r.queue_position}`;
  return `Building (${(r.imagebuilder_status ?? 'starting').replace(/_/g, ' ')})`;
}

// Ends early on abort; the next fetch with the aborted signal then throws.
const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done);
  });

// The server answers 202 while queued or building and 200 once the images exist; anything else is a failed build.
export async function build(
  server: string,
  request: BuildRequest,
  onProgress: (text: string) => void,
  signal: AbortSignal,
): Promise<BuildResult> {
  let res = await fetch(`${server}/api/v1/build`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
    signal,
  });
  for (;;) {
    const body = (await res.json()) as BuildResponse;
    if (res.status === 200 && body.bin_dir && body.images) {
      return {
        bin_dir: body.bin_dir,
        images: body.images,
        version: [body.version_number, body.version_code].filter(Boolean).join(' ') || request.version,
      };
    }
    if (res.status !== 202 || !body.request_hash) {
      const detail =
        typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail ?? `HTTP ${res.status}`);
      throw new BuildError(`Build failed: ${detail}`, body.stderr);
    }
    onProgress(progressText(body));
    await sleep(POLL_MS, signal);
    res = await fetch(`${server}/api/v1/build/${body.request_hash}`, { signal });
  }
}
