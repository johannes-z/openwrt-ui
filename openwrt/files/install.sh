#!/bin/sh
# Installs OpenWrt UI from the directory this script is in. Run on the router: sh install.sh
set -e
src=$(cd "$(dirname "$0")" && pwd)

if [ -t 1 ]; then
  bold=$(printf '\033[1m') dim=$(printf '\033[2m') green=$(printf '\033[32m') reset=$(printf '\033[0m')
else
  bold='' dim='' green='' reset=''
fi
step() { printf '%s%s%s\n' "$dim" "$1" "$reset"; }

# LuCI's own /www/index.html (its redirect) is kept once as /www/luci.html before ours replaces it.
if [ -f /www/index.html ] && [ ! -f /www/luci.html ]; then
  step "Keeping LuCI's start page as /www/luci.html"
  cp /www/index.html /www/luci.html
fi
step "Copying files to /www/ui, /usr/share/rpcd and /usr/libexec/rpcd"
rm -rf /www/ui
tar -C "$src" -cf - www usr | tar -xf - -C /
# Archives unpacked on Windows lose the executable bit, and rpcd only loads executable plugins.
chmod 755 /usr/libexec/rpcd/owui
step "Reloading rpcd"
/etc/init.d/rpcd reload

# ipaddr may be a list or carry a prefix length (192.168.1.1/24).
ip=$(uci -q get network.lan.ipaddr || true)
ip=${ip%% *}
ip=${ip%%/*}
printf '\n%sOpenWrt UI was installed successfully%s\n' "$green" "$reset"
printf 'Open %shttp://%s/%s to get started. LuCI stays at /cgi-bin/luci/\n' "$bold" "${ip:-<router address>}" "$reset"
