# Development

Requires [Bun](https://bun.sh).

## Simulated router

```sh
bun install
bun run mock      # OpenWrt 25.12 router with DSA, Wi-Fi 6, apk (default profile)
bun run mock:c7   # TP-Link Archer C7 v2: ath79, swconfig switch, 802.11n/ac, opkg
```

Log in as `root` with an empty password. The mock behaves like rpcd: changes are staged per session and _Apply_ writes real UCI files to `mock/.state/config/` (`mock/.state-archer-c7/` for the C7). `bun run mock:reset` starts both profiles over from `mock/seed*/`. To run both at once, start the second with `-- --port 5175 --bypass-lock`.

To try your own configuration, restore a router backup under _System > Backup / flash firmware_ in the mock; it stays in the git-ignored `mock/.state/`.

Against a real router: `ROUTER=http://192.168.1.1 bun run dev`.

## Scripts

| Command                                       | Purpose                                                                       |
| --------------------------------------------- | ----------------------------------------------------------------------------- |
| `bun run build`                               | Typecheck, build `dist/` and add-ins `dist-addins/`                           |
| `bun run test` / `typecheck` / `lint` / `fmt` | Checks and formatting                                                         |
| `bun run deploy root@192.168.1.1 openvpn`     | Build and install on a router over one SSH connection, with the named add-ins |

## Packages and installed files

Add `openwrt/` to an OpenWrt SDK or buildroot as a feed (after `bun run build`) to build `openwrt-ui` and one `openwrt-ui-addin-<id>` package per add-in. The packages leave LuCI's start page alone.

| Path                                     | Purpose                                                  |
| ---------------------------------------- | -------------------------------------------------------- |
| `/www/ui/`                               | The web app; add-ins in `/www/ui/addins/<id>/`           |
| `/www/index.html`                        | Redirect to `/ui/` (LuCI's original kept as `luci.html`) |
| `/usr/share/rpcd/acl.d/openwrt-ui*.json` | Permissions: `openwrt-ui-view` (read-only), `openwrt-ui` |
| `/usr/libexec/rpcd/owui`                 | rpcd plugin for features without a built-in call         |
| `/usr/libexec/openwrt-ui/addin`          | Installs and removes add-ins                             |

Releases are built by `.github/workflows/release.yml` from `v<version>` tags.
