# Writing add-ins

An add-in is an optional part of OpenWrt UI that is built and released with it but installed separately. It adds interface protocol forms and pages, and brings its own rpcd permissions. OpenVPN (`addins/openvpn/`) is the reference; `tunnels`, `modems`, `ssl-vpn`, `yggdrasil` and `extras` provide several protocols each.

## Layout

```
addins/<id>/
  src/index.ts     entry: default-exports the add-in definition
  src/*.tsx        the add-in's code, loaded on demand behind dynamic imports
  src/*.test.ts    unit tests (bun test)
  acl.json         rpcd permissions; {} if the forms need nothing beyond the core's
```

`<id>` matches `[a-z0-9-]+`. Add the add-in to `src/addins/catalog.ts` (title, description, provided protocols, size) and its install and remove command lines to `openwrt/files/acl.json` (see [Permissions](#permissions)); `scripts/acl.test.ts` fails until all three agree. Add a package for it to `openwrt/Makefile`, following `openwrt-ui-addin-openvpn`.

## Contract

```ts
import { ADDIN_API, defineAddin } from '@openwrt-ui/sdk/addin';

export default defineAddin({
  id: 'example',
  api: ADDIN_API,
  version: __OWUI_VERSION__,
  protocols: {
    example: { label: 'Example VPN', virtual: true, load: () => import('./example').then((m) => m.example) },
  },
  routes: [
    { group: 'Network', path: '/network/example', title: 'Example', load: () => import('./Page').then((m) => m.Page) },
  ],
});
```

- `protocols` maps a netifd protocol name to its label, `virtual` (the protocol creates its own device, so the editor hides the device selector) and a loader for its `ProtoDef`, the same definition the core protocol forms use (`src/features/network/protocols/types.ts`). The core adds the MTU option from `mtu` like for its own forms, so export plain definitions and do not call `register`. Core protocol names take precedence. Besides `d`, `iface` and `network`, forms get `virtual(proto)`, which says whether any protocol of the core or a loaded add-in creates its own device (for interface pickers like the relay form's).
- `routes` adds pages to an existing menu group, given by its title. `when` hides the entry like the core's conditional pages.
- Keep `index.ts` small: everything else belongs behind the dynamic imports, so that loading the add-in at startup costs one small request.
- `@openwrt-ui/sdk/addin` is bundled into the add-in, so `ADDIN_API` is the value it was built against. Raise `ADDIN_API` in `src/addins/types.ts` on incompatible changes to the contract or the SDK.

## SDK

Import everything else from `@openwrt-ui/sdk` (`src/sdk.ts`): the Preact hooks the app itself uses (`useState`, `useEffect`, `useRef`, `useMemo`, `useId`) and its types, the UI kit and toasts, the RPC helpers (`call`, `exec`, `readFile`, `writeFile`, `RpcError`), `uci`, `useDraft`, `useData`, `useCanWrite`, features, network helpers, `devices` (`network.device status`), and the protocol form helpers (fields, datatypes, file helpers, sub-sections, and the PPP options `PapChap`, `KeepaliveOptions`, `keepaliveErrors` and `useModemDevices` that the core PPP forms share with the modem forms). JSX compiles to `preact/jsx-runtime`, which `sdk.js` also provides. Importing `preact` or `preact/hooks` directly fails the add-in build: `sdk.js` re-exports only the Preact API the app keeps, so the shell stays tree-shaken, and going through `@openwrt-ui/sdk` lets the type checker catch anything it does not export. Add a re-export to `src/sdk.ts` when an add-in needs more.

The app build emits `src/sdk.ts` as `sdk.js` next to the app's own chunks, which it imports, so an add-in shares the app's single Preact instance and state. Only add-ins load `sdk.js`; without add-ins it is never requested.

## Building

`bun run build` builds the app and then every add-in (`bun run build:addins` builds all add-ins alone, `bun run build:addins openvpn tunnels` only the named ones). `scripts/build-addins.ts` builds each add-in with Vite in library mode into `dist-addins/<id>/` with `index.js` as its entry, keeps `preact/jsx-runtime` and `@openwrt-ui/sdk` external and rewrites them to `../../sdk.js`, which is where the app's `sdk.js` is relative to `/www/ui/addins/<id>/`. A `version` file is written next to it.

In development (`bun run mock`, `bun run dev`), the app imports `/addins/<id>/src/index.ts` for each installed add-in instead, so Vite serves the sources with hot reload. The mock's profiles say which add-ins are installed (`mock/hardware.ts`).

## Loading and version coupling

After login the app lists `/www/ui/addins` (one `file.list` call) and imports `./addins/<id>/index.js` for each directory before it shows the menu, so the menu and protocol lists do not change after rendering. An add-in loads only if its `api` equals `ADDIN_API` and its `version` equals the running OpenWrt UI version (`package.json`, injected at build time). Anything else, including a failed import, is reported in a toast and on _System → Add-ins_, and the add-in is skipped.

Exact version coupling keeps the SDK free of compatibility layers: an add-in is always built from the same commit as the core it runs in. The installers keep `/www/ui/addins` on updates, compare each add-in's `version` file with `/www/ui/version`, and the online installer reinstalls installed add-ins from the new release. Releases are tagged `v<version>`, and `addin install <id>` downloads `openwrt-ui-addin-<id>.tar.gz` from the release tagged with the installed version.

## Permissions

`acl.json` is installed as `/usr/share/rpcd/acl.d/openwrt-ui-addin-<id>.json`. rpcd reads every ACL file separately and grants a group's entries to the logins that have the group, so the file adds entries to the existing groups:

- `openwrt-ui-view`: everything any login may do. Only exact paths and command lines: rpcd matches entries with `fnmatch()`, where `*` and `?` also match `/`, `..` and spaces, and a bare program grants any arguments.
- `openwrt-ui`: what administrators may do in addition.

Other group names are rejected by `scripts/acl.test.ts`. rpcd grants permissions at login, which is why installing or removing an add-in takes effect after logging in again.

The core grants administrators exactly `/usr/libexec/openwrt-ui/addin install <id>` and `remove <id>` for every catalog id, never a pattern over ids.

## Release archive

`bun scripts/package.ts release` writes `release/openwrt-ui-addin-<id>/` with `www/ui/addins/<id>/`, `usr/share/rpcd/acl.d/openwrt-ui-addin-<id>.json` and an `install.sh` that runs `/usr/libexec/openwrt-ui/addin install-dir` on it; the release workflow publishes it as `openwrt-ui-addin-<id>.tar.gz`.
