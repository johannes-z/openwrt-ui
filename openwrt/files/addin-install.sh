#!/bin/sh
# Installs the OpenWrt UI add-in in the directory this script is in. Run on the router: sh install.sh
set -e
helper=/usr/libexec/openwrt-ui/addin
if [ ! -x "$helper" ]; then
  printf 'error: %s is missing; install or update OpenWrt UI first\n' "$helper" >&2
  exit 1
fi
exec "$helper" install-dir "$(cd "$(dirname "$0")" && pwd)"
