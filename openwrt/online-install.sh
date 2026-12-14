#!/bin/sh
# Installs or updates OpenWrt UI from the latest GitHub release; published as the release asset install.sh.
set -e
url=https://github.com/johannes-z/openwrt-ui/releases/latest/download/openwrt-ui.tar.gz
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

echo "Downloading $url"
# OpenWrt ships wget (uclient-fetch) with HTTPS, but neither curl nor unzip, hence a .tar.gz.
wget -qO "$tmp/openwrt-ui.tar.gz" "$url"
tar -xzf "$tmp/openwrt-ui.tar.gz" -C "$tmp"
sh "$tmp/openwrt-ui/install.sh"
