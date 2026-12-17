#!/bin/sh
# Installs or updates OpenWrt UI from the latest GitHub release; the README's one-liner runs it from main.
# Arguments name add-ins to install as well: wget -O- <this script's URL> | sh -s -- openvpn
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

# Add-ins are tied to the exact core version, so installed ones are reinstalled from the new release.
addins=''
add() {
  case "$1" in '' | *[!a-z0-9-]*) fail "invalid add-in id \"$1\"" ;; esac
  case " $addins " in *" $1 "*) ;; *) addins="$addins $1" ;; esac
}
for d in /www/ui/addins/*; do
  if [ -d "$d" ]; then add "${d##*/}"; fi
done
for id in "$@"; do add "$id"; done

# The API gives the tag and asset size, so the bar has a total and the download matches the shown version.
# GitHub's API rejects requests without a User-Agent.
wget -U openwrt-ui-installer -O "$tmp/release.json" "https://api.github.com/repos/$repo/releases/latest" 2>"$tmp/wget.log" ||
  fail "could not read the latest release from api.github.com: $(tail -n 1 "$tmp/wget.log")"
tag=$(jsonfilter -i "$tmp/release.json" -e '@.tag_name') || fail "api.github.com returned no release"
# The API asset URL redirects straight to release-assets.githubusercontent.com; github.com is unreachable from some networks.
url=$(jsonfilter -i "$tmp/release.json" -e "@.assets[@.name=\"$asset\"].url") ||
  fail "release $tag has no $asset"
size=$(jsonfilter -i "$tmp/release.json" -e "@.assets[@.name=\"$asset\"].size") ||
  fail "release $tag lists no size for $asset"

if [ -d /www/ui ]; then action=Updating; else action=Installing; fi
printf '%s OpenWrt UI %s%s%s\n' "$action" "$bold" "$tag" "$reset"

step "Downloading $asset ($(((size + 1023) / 1024)) KB)"
# OpenWrt ships wget (uclient-fetch) with HTTPS, but neither curl nor unzip, hence a .tar.gz.
: >"$tmp/$asset"
wget -U openwrt-ui-installer --header 'Accept: application/octet-stream' -O "$tmp/$asset" "$url" 2>"$tmp/wget.log" &
pid=$!
if [ -t 1 ]; then
  while kill -0 "$pid" 2>/dev/null; do
    bar "$(wc -c <"$tmp/$asset")" "$size"
    # OpenWrt's busybox sleep takes whole seconds only.
    sleep 1
  done
fi
wait "$pid" || fail "download of $url failed: $(tail -n 1 "$tmp/wget.log")"
if [ -t 1 ]; then
  bar "$size" "$size"
  echo
fi

step "Extracting"
tar -xzf "$tmp/$asset" -C "$tmp"
sh "$tmp/openwrt-ui/install.sh"

failed=''
for id in $addins; do
  printf '\nInstalling add-in %s%s%s\n' "$bold" "$id" "$reset"
  /usr/libexec/openwrt-ui/addin install "$id" || failed="$failed $id"
done
[ -z "$failed" ] || fail "could not install add-in(s):$failed"
