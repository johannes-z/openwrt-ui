import { useEffect, useRef, useState } from 'preact/hooks';
import * as dev from '../../lib/device';
import { features } from '../../lib/features';
import { useData } from '../../lib/hooks';
import { call, errorText, readFile, RpcError, UBUS_NOT_FOUND } from '../../lib/rpc';
import * as uci from '../../lib/uci';
import { AsyncButton, Card, ErrorBox, Field, KV, Loading, Page, Pre, Select, Text } from '../../ui/kit';
import * as asu from './asu';
import { optionalConfig, upload } from './io';
import { checkImage, FIRMWARE, FlashModal, flashEnv, type ImageCheck } from './firmware';

type Build =
  | { state: 'building'; progress: string }
  | { state: 'failed'; error: string; log?: string }
  | { state: 'built'; result: asu.BuildResult; image: asu.Image };

async function exists(path: string): Promise<boolean> {
  try {
    await call('file', 'stat', { path });
    return true;
  } catch (e) {
    if (e instanceof RpcError && e.code === UBUS_NOT_FOUND) return false;
    throw e;
  }
}

async function loadDevice() {
  const [board, world, cfg, feats] = await Promise.all([
    dev.board(),
    readFile('/etc/apk/world'),
    optionalConfig('attendedsysupgrade'),
    features(),
  ]);
  // OpenWrt 25+ ships apk and its world file; earlier releases ship opkg.
  const packages = world
    ? asu.apkTopLevel(await readFile('/lib/apk/db/installed'), world)
    : asu.opkgTopLevel(await readFile('/usr/lib/opkg/status'));
  // Settings of luci-app-attendedsysupgrade and owut, when installed, so all clients request the same image.
  const server = (
    uci.opt(
      cfg.find((s) => s['.type'] === 'server'),
      'url',
    ) ?? asu.DEFAULT_SERVER
  ).replace(/\/+$/, '');
  const rootfsSize = uci.opt(
    cfg.find((s) => s['.name'] === 'owut'),
    'rootfs_size',
  );
  const efi = asu.isEfiTarget(board.release.target) && (await exists('/sys/firmware/efi'));
  const env = feats.sysupgrade ? await flashEnv() : undefined;
  return { board, packages, server, rootfsSize, efi, env };
}

export function Upgrade() {
  const data = useData(loadDevice);
  const [overview, setOverview] = useState<asu.Overview>();
  const [version, setVersion] = useState<string>();
  const [pkgText, setPkgText] = useState<string>();
  const [rootfs, setRootfs] = useState<string>();
  const [build, setBuild] = useState<Build>();
  const [check, setCheck] = useState<ImageCheck>();
  const abort = useRef<AbortController>(undefined);
  useEffect(() => () => abort.current?.abort(), []);

  const d = data.data;
  if (!d) {
    return (
      <Page title="Attended Sysupgrade">
        <ErrorBox error={data.error} />
        <Loading lines={6} />
      </Page>
    );
  }

  const release = d.board.release;
  const newer = overview ? asu.newerReleases(release.version, overview.latest) : [];
  const selected = version ?? newer[0] ?? release.version;
  const packages = (pkgText ?? d.packages.join(' ')).split(/[\s,]+/).filter(Boolean);
  const rootfsText = rootfs ?? d.rootfsSize ?? '';
  const rootfsMb = rootfsText ? Number(rootfsText) : undefined;
  const rootfsInvalid = rootfsMb !== undefined && !(Number.isInteger(rootfsMb) && rootfsMb >= 1 && rootfsMb <= 1024);

  const checkUpdates = async () => setOverview(await asu.overview(d.server));

  const requestImage = async () => {
    abort.current?.abort();
    const ctl = new AbortController();
    abort.current = ctl;
    setBuild({ state: 'building', progress: 'Sending request' });
    try {
      const ov = overview ?? (await asu.overview(d.server));
      const changes = ov.branches[asu.branchOf(selected)]?.package_changes ?? [];
      const result = await asu.build(
        d.server,
        {
          profile: d.board.board_name,
          target: release.target,
          version: selected,
          packages: changes.length
            ? asu.applyPackageChanges(packages, changes, await asu.revision(d.server, selected, release.target))
            : packages,
          diff_packages: true,
          filesystem: d.board.rootfs_type,
          rootfs_size_mb: rootfsMb,
          client: 'openwrt-ui',
        },
        (progress) => setBuild({ state: 'building', progress }),
        ctl.signal,
      );
      const image = asu.selectImage(result.images, d.board.rootfs_type, release.target, d.efi);
      if (!image) throw new asu.BuildError('The server built no sysupgrade image matching this device');
      setBuild({ state: 'built', result, image });
    } catch (e) {
      // Aborted when the page is left or a newer request replaced this one; nothing is left to show it in.
      if (ctl.signal.aborted) return;
      setBuild({ state: 'failed', error: errorText(e), log: e instanceof asu.BuildError ? e.log : undefined });
    }
  };

  const install = async (result: asu.BuildResult, image: asu.Image) => {
    const res = await fetch(asu.imageUrl(d.server, result, image));
    if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}`);
    const uploaded = await upload(FIRMWARE, await res.blob());
    if (uploaded.sha256sum !== image.sha256) {
      throw new Error('The image on the router does not match the checksum reported by the build server');
    }
    setCheck(await checkImage(uploaded));
  };

  return (
    <Page title="Attended Sysupgrade">
      <ErrorBox error={data.error} />
      <div class="grid-2">
        <Card
          title="Installed firmware"
          actions={
            <AsyncButton small onClick={checkUpdates}>
              Check for updates
            </AsyncButton>
          }
        >
          <KV
            rows={[
              ['Version', `${release.version} ${release.revision}`],
              ['Target', release.target],
              ['Profile', d.board.board_name],
              ['Filesystem', d.board.rootfs_type ?? '—'],
              ['Build server', d.server],
            ]}
          />
          {overview && (
            <div class="note" style={{ marginTop: '12px' }}>
              {newer.length
                ? `OpenWrt ${newer.join(', ')} available.`
                : 'No newer release. You can still rebuild the installed version, for example to change packages.'}
            </div>
          )}
        </Card>
        <Card title="Request image">
          <p class="muted">
            The build server creates a sysupgrade image with the packages below. Nothing is written to the router until
            you flash it.
          </p>
          <Select
            label="Version"
            value={selected}
            onChange={setVersion}
            options={[
              ...newer.map((v): [string, string] => [v, v]),
              [release.version, `${release.version} (installed)`],
            ]}
          />
          <Field label="Packages" hint="Packages installed on purpose; their dependencies are added automatically.">
            {(id) => (
              <textarea
                id={id}
                class="mono"
                value={pkgText ?? d.packages.join(' ')}
                onInput={(e) => setPkgText(e.currentTarget.value)}
                spellcheck={false}
                style={{ minHeight: '140px' }}
              />
            )}
          </Field>
          <Text
            label="Root filesystem size (MB)"
            value={rootfsText}
            onInput={setRootfs}
            placeholder="target default"
            error={rootfsInvalid && 'A whole number from 1 to 1024'}
          />
          <AsyncButton
            kind="primary"
            disabled={rootfsInvalid || !packages.length || build?.state === 'building'}
            onClick={requestImage}
          >
            Request image
          </AsyncButton>
          {build?.state === 'building' && (
            <div class="note" role="status" style={{ marginTop: '12px' }}>
              {build.progress}…
            </div>
          )}
          {build?.state === 'failed' && (
            <>
              <div class="error-box" role="alert" style={{ marginTop: '12px' }}>
                {build.error}
              </div>
              {build.log && <Pre text={build.log} />}
            </>
          )}
          {build?.state === 'built' && (
            <div style={{ marginTop: '12px' }}>
              <KV
                rows={[
                  ['Version', build.result.version],
                  ['Image', build.image.name],
                  ['SHA-256', <code key="sha">{build.image.sha256}</code>],
                ]}
              />
              {d.env ? (
                <AsyncButton kind="primary" onClick={() => install(build.result, build.image)}>
                  Download &amp; verify
                </AsyncButton>
              ) : (
                <p class="muted">This device has no sysupgrade support; flash the image manually.</p>
              )}
            </div>
          )}
        </Card>
      </div>
      {check && d.env && <FlashModal check={check} env={d.env} onClose={() => setCheck(undefined)} />}
    </Page>
  );
}
