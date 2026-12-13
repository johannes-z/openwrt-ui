#!/bin/sh
# Installs OpenWrt UI from the directory this script is in. Run on the router: sh install.sh
set -e
src=$(cd "$(dirname "$0")" && pwd)

# LuCI's own /www/index.html (its redirect) is kept once as /www/luci.html before ours replaces it.
if [ -f /www/index.html ] && [ ! -f /www/luci.html ]; then cp /www/index.html /www/luci.html; fi
rm -rf /www/ui
tar -C "$src" -cf - www usr | tar -xf - -C /
# Archives unpacked on Windows lose the executable bit, and rpcd only loads executable plugins.
chmod 755 /usr/libexec/rpcd/owui
/etc/init.d/rpcd reload
echo "OpenWrt UI installed at /ui/; the router address now opens it. LuCI: /cgi-bin/luci/"
