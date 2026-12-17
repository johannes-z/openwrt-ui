# Changelog

## [0.7.0] - 2026-12-17

### Features

- Rework the bridge VLAN editor and regroup the menu like LuCI

### Bug Fixes

- _(dhcp)_ Show DHCP pages when odhcpd's ubus object is missing

## [0.6.0] - 2026-12-17

### Features

- Cover LuCI's default install and add installable add-ins

## [0.5.0] - 2026-12-16

### Features

- _(system)_ Add attended sysupgrade firmware upgrade page

### Bug Fixes

- _(wireless)_ Read radio status through the owui plugin on OpenWrt 25.12
- _(acl)_ Grant list instead of stat on /usr/bin/apk

## [0.4.0] - 2026-12-16

### Features

- _(software)_ Show whether a package command is running, finished or failed

## [0.3.1] - 2026-12-16

### Bug Fixes

- _(install)_ Avoid github.com and report download errors

## [0.3.0] - 2026-12-16

### Features

- _(install)_ Show steps and download progress in the installer

## [0.2.6] - 2026-12-16

### Features

- _(firewall)_ Warn about traffic rules that can never match
- _(network)_ Redesign the bridge VLAN matrix and offer only usable bridge ports

### Bug Fixes

- _(ui)_ Keep grid columns inside narrow cards

## [0.2.5] - 2026-12-15

### Miscellaneous

- _(release)_ Generate the changelog and release notes with git-cliff

## [0.2.4] - 2026-12-15

### Bug Fixes

- _(firewall)_ Align traffic rule columns across direction groups

### Documentation

- Move the AI disclaimer below the README heading

### Miscellaneous

- Add a release script for bumpp

## [0.2.3] - 2026-12-14

### Features

- _(install)_ Add a one-line installer and uninstall instructions

### Documentation

- Add AI disclaimer to the README

## [0.2.2] - 2026-12-13

### Testing

- _(deploy)_ Stop depending on a prior build

## [0.2.1] - 2026-12-13

### Miscellaneous

- Install bun canary in release workflow

## [0.2.0] - 2026-12-13

### Features

- Add OpenWrt UI with a mock router
- Add user roles, apply bar and guided setup
- Implement session management with timeout and renewal prompts

### Performance

- _(build)_ Load the app shell as a single file

### Refactor

- _(ui)_ Share the dialog save footer and interface order

### Miscellaneous

- Publish an installable zip for every tag
- Add MIT license
