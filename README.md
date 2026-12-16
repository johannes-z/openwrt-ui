# OpenWrt UI

> [!NOTE]
> This project was developed with AI coding assistants under human direction. Every change was reviewed and tested by the maintainer before release. It still comes without warranty; see [License](#license). Keep a backup of your configuration (_Backup & flash → Download backup_), keep LuCI installed until you trust it, and read the install script before running it.

A small, fast web interface for OpenWrt routers. It is a static single-page app (about **70 KB gzipped**, 205 KB uncompressed in total, loaded per section on demand; LuCI installs about 2.8 MB) that talks directly to the router's existing `rpcd`/`ubus` JSON-RPC endpoint, the same backend LuCI uses. There is no server-side code to run: no Lua, no ucode, no CGI templates.

![Overview](docs/screenshots/overview.jpg)

## Features

**Status**

- Overview: system, firmware, uptime, load, memory and flash usage, interfaces, Wi-Fi radios, live CPU/traffic sparklines
- Metrics: live charts for traffic per device, CPU, load, memory and tracked connections, plus Wi-Fi signal per client and per-device counters with error/drop totals
- System and kernel log with search, severity filter and auto-refresh
- Processes with terminate/kill

**Guided setup**

- Add a network: a guest or IoT/smart-home network in one form. It creates the bridge, interface, DHCP pool, a firewall zone that only allows DHCP and DNS to the router, internet access, access from chosen zones and the Wi-Fi networks. A free subnet and name are suggested, and a summary lists every step before anything is staged.
- Expose a device: open a port for a device (presets for HTTPS, SSH, WireGuard, Plex, Minecraft or custom ports). Reserves the device's address in the same step if needed and warns about ports that are already forwarded. Also available as "Open port" next to each client.

**Network**

- Interfaces: status cards (addresses, gateway, traffic, uptime, DHCP pool) with restart/stop; editor for static, DHCP, DHCPv6, PPPoE and unmanaged interfaces covering addresses (CIDR), DNS, MTU, metric, IPv6 assignment, the firewall zone and the DHCP server, all in one dialog
- Devices & VLANs: every physical and configured device with link speed, MAC, MTU and members; bridge editor with a port × VLAN matrix for bridge VLAN filtering (untagged, tagged, PVID); 802.1Q VLAN devices
- Wireless: radios (band, channel, width, power, country), SSIDs (security, network, hidden, isolation, 802.11r) with on/off switches, connected clients with signal and rates, scan for nearby networks
- Static routes (IPv4/IPv6) and the active routing table
- Diagnostics: ping, traceroute, DNS lookup

**DHCP & DNS**

- Clients & leases: one list merging DHCP leases, static reservations, the ARP table and Wi-Fi associations, showing online status, wired or Wi-Fi with signal, lease countdown and network. Filter by type, network and online state; reserve an address in one click or for many clients at once. Per-pool usage bars show dynamic, reserved and free addresses.
- Static leases: conflict detection (duplicate IP or MAC, router address, outside every subnet, address currently leased to another device), "suggest free address" that prefers addresses outside the dynamic pool, several MACs per host, DNS registration, DHCPv6 DUID/host ID, bulk delete, CSV export and import (CSV or `/etc/ethers` style)
- DHCP pools per interface with a live range preview, DHCPv6/RA modes and DHCP options
- DNS: resolver settings (upstream servers, rebind protection, overrides, and more) plus local host records and CNAME aliases

**Firewall**

- Zones with policy badges, a clickable zone-to-zone forwarding matrix, and the default policies and offloading settings
- Port forwards with on/off switches, internal-host picker from known clients, source restrictions, NAT loopback
- Traffic rules shown as plain sentences ("Allow TCP from zone wan to this device port 22"), with on/off switches, reordering, zone filter and search
- NAT rules (SNAT, MASQUERADE, exclusions)
- View the active fw4/nftables ruleset

**System**

- Hostname, timezone, logging, NTP; sync the router clock to the browser
- Router password, SSH server settings and authorized keys, HTTPS redirect
- Users: extra logins with their own password, as **Administrator** or **Read-only**. Read-only users see status and all settings (including Wi-Fi and PPPoE passwords) but cannot change anything, run maintenance commands or download backups.
- Software: installed packages, update, search, install and remove (works with both `apk` and `opkg`)
- Startup: enable, disable, start, stop or restart services; edit `/etc/rc.local`
- Scheduled tasks (crontab) with validation
- Backup download and restore, firmware upload with image verification before flashing, factory reset, reboot
- Firmware upgrade (attended sysupgrade): checks the build server LuCI uses for newer releases, requests an image with the installed packages, verifies its checksum and flashes it. Server URL and root filesystem size are taken from `luci-app-attendedsysupgrade`/`owut` settings when present.
- UCI editor: view and edit every option of every `/etc/config` file, for settings without a dedicated page (LEDs, mount points, add-on packages, …)

**Changes work like LuCI's, with less friction.** Every edit is staged on the router, not applied. While changes are pending, a bar at the bottom of every page offers **Apply now**, **Revert** and **Review**. Review shows the pending changes as a runnable `uci` script you can also copy. Applying uses LuCI's rollback protection: if the router becomes unreachable, for example after an IP change, it rolls back automatically after 30 seconds.

**Sessions end after an hour without activity**, as in LuCI. A minute before, a bar counts down and offers **Stay logged in**, and warns if unsaved changes would be lost. If the session ends anyway, a dialog asks for the password again on top of the current page, so open forms and dialogs stay as they were.

| Clients & leases                         | Firewall zones                             | Metrics                                  |
| ---------------------------------------- | ------------------------------------------ | ---------------------------------------- |
| ![Clients](docs/screenshots/clients.jpg) | ![Firewall](docs/screenshots/firewall.jpg) | ![Metrics](docs/screenshots/metrics.jpg) |

## Requirements on the router

These packages, which every image with LuCI already includes:

`rpcd` · `rpcd-mod-file` · `rpcd-mod-iwinfo` · `uhttpd` · `uhttpd-mod-ubus` · `cgi-io`

On an image without LuCI, install them first (`apk add …` on OpenWrt 25+, `opkg install …` before). OpenWrt UI can be installed alongside LuCI or instead of it.

## Install

Log in to the router with SSH (`ssh root@192.168.1.1`; `ssh` comes with Windows 10+, macOS and Linux) and run:

```sh
wget -O- https://raw.githubusercontent.com/johannes-z/openwrt-ui/main/openwrt/online-install.sh | sh
```

Then open `http://192.168.1.1/` and log in as `root` with the router password. Run the same command again to update.

The script looks up the latest [release](../../releases) on GitHub, downloads it with a progress bar and installs it, printing each step. It needs internet access on the router and HTTPS support in `wget`, which current OpenWrt images include. The lookup uses GitHub's API, which allows 60 requests per hour per IP address.

### From a release, without internet on the router

Every release also has a ready-to-install `openwrt-ui-<version>.zip`, built by GitHub Actions.

1. Download the zip from the latest release on your computer and extract it. You get a folder named `openwrt-ui`.
2. In a terminal in the folder that contains `openwrt-ui`, copy it to the router and run the installer (replace the address with yours):

   ```sh
   scp -O -r openwrt-ui root@192.168.1.1:/tmp/
   ssh root@192.168.1.1 "sh /tmp/openwrt-ui/install.sh && rm -rf /tmp/openwrt-ui"
   ```

   `-O` is needed because OpenWrt's SSH server (dropbear) has no SFTP. You enter the router password once per command; to skip it, add your public key under _Administration → SSH public keys_.

3. Open `http://192.168.1.1/` and log in as `root` with the router password.

To update, repeat the steps with a newer release.

### From source

Requires [Bun](https://bun.sh) on your computer:

```sh
bun install
bun run deploy root@192.168.1.1
```

This builds the UI and runs the same installer over a single SSH connection, so you enter the router password once. Running it again updates the UI.

### After installing

The router address now opens OpenWrt UI. LuCI, if installed, stays available at `/cgi-bin/luci/`; its original start page is kept as `/www/luci.html`. To make LuCI the start page again, run `mv /www/luci.html /www/index.html` on the router.

To build an installable package instead, add the `openwrt/` directory to an OpenWrt SDK or buildroot as a package feed (run `bun run build` first; the package installs `../dist`). The package does not replace the start page, because LuCI owns `/www/index.html`.

### What gets installed

| Path                                    | Purpose                                                                                               |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `/www/ui/`                              | The static web app                                                                                    |
| `/www/index.html`                       | Start page that redirects to `/ui/` (not by the SDK package; LuCI's original kept as `luci.html`)     |
| `/usr/share/rpcd/acl.d/openwrt-ui.json` | rpcd permissions: `openwrt-ui-view` (read-only role) and `openwrt-ui` (changes, backups, maintenance) |
| `/usr/libexec/rpcd/owui`                | A small shell plugin for changing the password and reading Wi-Fi status (no working built-in call)    |

## Uninstall

If you installed with the command above, the zip or `bun run deploy`, run on the router:

```sh
rm -rf /www/ui /usr/share/rpcd/acl.d/openwrt-ui.json /usr/libexec/rpcd/owui
if [ -f /www/luci.html ]; then mv /www/luci.html /www/index.html; else rm -f /www/index.html; fi
/etc/init.d/rpcd reload
```

The second line restores LuCI's start page, or removes the redirect if there was none. Your router settings stay untouched.

Users added under _Administration → Users_ stay in `/etc/config/rpcd` without any permissions; delete them there before uninstalling if you no longer need them.

If you installed the SDK package instead, remove it with `apk del openwrt-ui` (OpenWrt 25+) or `opkg remove openwrt-ui`; it never replaced the start page.

## Try it without a router

The mock serves a simulated router (dual-band Wi-Fi, DSA switch, a dozen clients, live counters) behind the same ubus API:

```sh
bun install
bun run mock
```

Open the printed address and log in as `root` with an empty password (use _Administration → Router password_ to set one).

The mock behaves like rpcd: edits are staged per session, `uci changes` lists them, and **Save & Apply** writes real UCI files to `mock/.state/config/`, so you can inspect exactly what would land in `/etc/config` on a router. Applying with rollback really rolls back if it isn't confirmed. Status pages reflect the applied configuration; for example, a new static lease changes that client's address. Run `bun run mock:reset` to start over from `mock/seed/`.

To explore your own router's configuration, download a backup on the router (LuCI or OpenWrt UI: _Backup & flash → Download backup_), then restore it in the mock under _Backup & flash → Restore_. The mock loads `/etc/config/*`, `/etc/rc.local`, the crontab and the SSH keys from the archive. The simulated hardware (ports, bridges, VLAN devices) follows the restored configuration. Your backup stays on your machine, in the git-ignored `mock/.state/`.

Development against real hardware: `ROUTER=http://192.168.1.1 bun run dev` proxies `/ubus` and `/cgi-bin` to the router.

## Scripts

| Command                        | Purpose                                                          |
| ------------------------------ | ---------------------------------------------------------------- |
| `bun run mock`                 | Dev server with the simulated router                             |
| `bun run dev`                  | Dev server; set `ROUTER` to proxy to a real router               |
| `bun run build`                | Typecheck and build into `dist/`                                 |
| `bun run test`                 | Unit tests                                                       |
| `bun run typecheck`            | TypeScript check only                                            |
| `bun run fmt`                  | Format with bun's built-in formatter (settings in `bunfig.toml`) |
| `bun run lint`                 | Lint with bun's built-in linter, including type-aware rules      |
| `bun run mock:reset`           | Reset the mock's state                                           |
| `bun run deploy <user@router>` | Build and install on a router over one SSH connection            |

## Limitations

- It covers LuCI's core (`luci-mod-status`, `luci-mod-network`, `luci-mod-system`, firewall, DHCP/DNS) plus the UCI editor. It does not load LuCI add-on apps (`luci-app-*`); their settings can be edited with the UCI editor.
- Metric history is collected while the page is open and isn't stored on the router.
- English only.
- In the mock, flashing firmware is simulated: the image is accepted but nothing is flashed. Restoring a backup works (see above). Firmware upgrade requests in the mock fail at the build server, because the simulated device profile does not exist.

## License

[MIT](LICENSE)
