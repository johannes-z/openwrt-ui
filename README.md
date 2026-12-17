# OpenWrt UI

> [!NOTE]
> This project was developed with AI coding assistants under human direction. Every change was reviewed and tested by the maintainer before release. It still comes without warranty; see [License](#license). Keep a backup of your configuration and keep LuCI installed until you trust it.

A small, fast web interface for OpenWrt. It runs entirely in the browser and talks to the router's existing `rpcd`/`ubus` backend, the same one LuCI uses: no Lua, no server-side code, about 580 KB in total (LuCI: about 2.8 MB), loaded page by page.

![Overview](docs/screenshots/overview.jpg)

## Features

- **Everything LuCI's default install offers:** status, interfaces, devices and VLANs, switch (swconfig), wireless, routing, DHCP and DNS, firewall, software, backup and firmware upgrade, plus a UCI editor for everything else.
- **Adapts to the router:** only options the hardware and installed packages support are shown, from a TP-Link Archer C7 to a GL.iNet Flint 2.
- **Guided setup:** add a guest or IoT network, or expose a device, in one form.
- **Readable:** clients merged from leases, ARP and Wi-Fi; firewall rules shown as sentences, with warnings for rules that never match.
- **Safe changes:** edits are staged, reviewable as a `uci` script and applied with LuCI's automatic rollback.
- **Read-only logins** for people who should look but not touch.
- **[Add-ins](#add-ins)** for rarely needed protocols, installed on demand.

| Wireless                                   | Interfaces                                     | Firewall rules                                   |
| ------------------------------------------ | ---------------------------------------------- | ------------------------------------------------ |
| ![Wireless](docs/screenshots/wireless.jpg) | ![Interfaces](docs/screenshots/interfaces.jpg) | ![Firewall rules](docs/screenshots/firewall.jpg) |

## Install

On the router (via `ssh root@192.168.1.1`):

```sh
wget -O- https://raw.githubusercontent.com/johannes-z/openwrt-ui/main/openwrt/online-install.sh | sh
```

Then open `http://192.168.1.1/` and log in as `root`. Run the command again to update. LuCI, if installed, stays at `/cgi-bin/luci/`.

**Without internet on the router:** download `openwrt-ui-<version>.zip` from the [latest release](../../releases), extract it and run:

```sh
scp -O -r openwrt-ui root@192.168.1.1:/tmp/
ssh root@192.168.1.1 "sh /tmp/openwrt-ui/install.sh && rm -rf /tmp/openwrt-ui"
```

Requires `rpcd`, `rpcd-mod-file`, `rpcd-mod-iwinfo`, `uhttpd`, `uhttpd-mod-ubus` and `cgi-io`, which every image with LuCI includes.

## Add-ins

Protocols few routers need ship separately, so the base install stays small. Install them under _System → Add-ins_ (the router downloads them; log in again afterwards), or name them when running the installer:

```sh
wget -O- https://raw.githubusercontent.com/johannes-z/openwrt-ui/main/openwrt/online-install.sh | sh -s -- openvpn tunnels
```

| Add-in      | Interface forms for                                              |
| ----------- | ---------------------------------------------------------------- |
| `openvpn`   | OpenVPN                                                          |
| `tunnels`   | GRE, GRETAP, IPIP, VTI, XFRM, VXLAN                              |
| `modems`    | 3G/UMTS, QMI, MBIM, NCM, ModemManager                            |
| `ssl-vpn`   | OpenConnect, openfortivpn, VPNC                                  |
| `yggdrasil` | Yggdrasil                                                        |
| `extras`    | relay, external, Avahi IPv4LL, Homenet, Unet, Nebula, batman-adv |

Each release also has an `openwrt-ui-addin-<id>.tar.gz` for offline installation.

## Uninstall

```sh
rm -rf /www/ui /usr/share/rpcd/acl.d/openwrt-ui*.json /usr/libexec/rpcd/owui /usr/libexec/openwrt-ui
if [ -f /www/luci.html ]; then mv /www/luci.html /www/index.html; else rm -f /www/index.html; fi
/etc/init.d/rpcd reload
```

Your router settings stay untouched.

## Limitations

- LuCI add-on apps (`luci-app-*`) are not supported; edit their settings in the UCI editor.
- VPN certificate and config files must be copied to the router manually (e.g. with `scp`).
- After applying LED or mount point changes, use _Restart LEDs_ or _Mount attached devices_.
- English only. Metric history lasts only while the page is open.

## Development

See [docs/development.md](docs/development.md) for the simulated router, scripts and packaging, and [docs/addins.md](docs/addins.md) for writing add-ins.

## License

[MIT](LICENSE)
