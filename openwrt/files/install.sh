#!/bin/sh
# Installs OpenWrt UI from the directory this script is in. Run on the router: sh install.sh
set -e
src=$(cd "$(dirname "$0")" && pwd)

if [ -t 1 ]; then
  bold=$(printf '\033[1m') dim=$(printf '\033[2m') green=$(printf '\033[32m') yellow=$(printf '\033[33m') reset=$(printf '\033[0m')
else
  bold='' dim='' green='' yellow='' reset=''
fi
step() { printf '%s%s%s\n' "$dim" "$1" "$reset"; }

# LuCI's own /www/index.html (its redirect) is kept once as /www/luci.html before ours replaces it.
if [ -f /www/index.html ] && [ ! -f /www/luci.html ]; then
  step "Keeping LuCI's start page as /www/luci.html"
  cp /www/index.html /www/luci.html
fi
step "Copying files to /www/ui, /usr/share/rpcd and /usr/libexec"
# Installed add-ins stay; add-ins shipped along with this installer replace theirs as a whole.
if [ -d /www/ui ]; then
  for f in /www/ui/*; do
    [ "$f" = /www/ui/addins ] || rm -rf "$f"
  done
fi
for d in "$src"/www/ui/addins/*; do
  if [ -d "$d" ]; then rm -rf "/www/ui/addins/${d##*/}"; fi
done
tar -C "$src" -cf - www usr | tar -xf - -C /
# Archives unpacked on Windows lose the executable bit, and rpcd only loads executable plugins.
chmod 755 /usr/libexec/rpcd/owui /usr/libexec/openwrt-ui/addin
step "Reloading rpcd"
/etc/init.d/rpcd reload

# Add-ins load only into the OpenWrt UI version they were built with.
version=$(cat /www/ui/version)
for d in /www/ui/addins/*; do
  [ -d "$d" ] || continue
  id=${d##*/}
  built=$(cat "$d/version" 2>/dev/null || echo unknown)
  if [ "$built" = "$version" ]; then
    step "Add-in $id $built"
  else
    printf '%swarning%s: add-in %s is built for OpenWrt UI %s and is not loaded by %s; reinstall it under System > Add-ins or with: /usr/libexec/openwrt-ui/addin install %s\n' \
      "$yellow" "$reset" "$id" "$built" "$version" "$id"
  fi
done

# ipaddr may be a list or carry a prefix length (192.168.1.1/24).
ip=$(uci -q get network.lan.ipaddr || true)
ip=${ip%% *}
ip=${ip%%/*}
printf '\n%sOpenWrt UI was installed successfully%s\n' "$green" "$reset"
printf 'Open %shttp://%s/%s to get started. LuCI stays at /cgi-bin/luci/\n' "$bold" "${ip:-<router address>}" "$reset"
