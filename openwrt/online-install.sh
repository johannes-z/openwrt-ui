#!/bin/sh
# Installs or updates OpenWrt UI from the latest GitHub release; published as the release asset install.sh.
set -e
repo=johannes-z/openwrt-ui
asset=openwrt-ui.tar.gz
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

if [ -t 1 ]; then
  bold=$(printf '\033[1m') dim=$(printf '\033[2m') red=$(printf '\033[31m') reset=$(printf '\033[0m')
else
  bold='' dim='' red='' reset=''
fi
step() { printf '%s%s%s\n' "$dim" "$1" "$reset"; }
fail() {
  printf '%serror%s: %s\n' "$red" "$reset" "$1" >&2
  exit 1
}
bar() {
  pct=$(($1 * 100 / $2))
  [ "$pct" -le 100 ] || pct=100
  fill=$((pct * 40 / 100))
  printf '\r%s%s %3d%%' "$(printf '%*s' "$fill" '' | tr ' ' '#')" "$(printf '%*s' $((40 - fill)) '')" "$pct"
}

# The API gives the tag and asset size, so the bar has a total and the download matches the shown version.
# GitHub's API rejects requests without a User-Agent.
wget -q -U openwrt-ui-installer -O "$tmp/release.json" "https://api.github.com/repos/$repo/releases/latest" ||
  fail "could not read the latest release from api.github.com (no internet, or GitHub's rate limit of 60 requests per hour)"
tag=$(jsonfilter -i "$tmp/release.json" -e '@.tag_name')
url=$(jsonfilter -i "$tmp/release.json" -e "@.assets[@.name=\"$asset\"].browser_download_url") ||
  fail "release $tag has no $asset"
size=$(jsonfilter -i "$tmp/release.json" -e "@.assets[@.name=\"$asset\"].size")

if [ -d /www/ui ]; then action=Updating; else action=Installing; fi
printf '%s OpenWrt UI %s%s%s\n' "$action" "$bold" "$tag" "$reset"

step "Downloading $asset ($(((size + 1023) / 1024)) KB)"
# OpenWrt ships wget (uclient-fetch) with HTTPS, but neither curl nor unzip, hence a .tar.gz.
: >"$tmp/$asset"
wget -qO "$tmp/$asset" "$url" &
pid=$!
if [ -t 1 ]; then
  while kill -0 "$pid" 2>/dev/null; do
    bar "$(wc -c <"$tmp/$asset")" "$size"
    sleep 0.1
  done
fi
wait "$pid" || fail "download of $url failed"
if [ -t 1 ]; then
  bar "$size" "$size"
  echo
fi

step "Extracting"
tar -xzf "$tmp/$asset" -C "$tmp"
sh "$tmp/openwrt-ui/install.sh"
