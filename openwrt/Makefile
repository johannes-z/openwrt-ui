# OpenWrt SDK / buildroot package. Run `bun run build` in the repository root first; this packages ../dist.
include $(TOPDIR)/rules.mk

PKG_NAME:=openwrt-ui
PKG_VERSION:=0.2.5
PKG_RELEASE:=1
PKG_LICENSE:=MIT

include $(INCLUDE_DIR)/package.mk

define Package/openwrt-ui
  SECTION:=admin
  CATEGORY:=Administration
  TITLE:=Small, fast web interface (talks to rpcd/ubus directly)
  DEPENDS:=+rpcd +rpcd-mod-file +rpcd-mod-iwinfo +uhttpd +uhttpd-mod-ubus +cgi-io
  PKGARCH:=all
endef

define Package/openwrt-ui/description
  A compact web interface for OpenWrt served as static files from /www/ui.
  All logic runs in the browser and uses the ubus JSON-RPC endpoint of uhttpd.
endef

define Build/Compile
endef

define Package/openwrt-ui/install
	$(INSTALL_DIR) $(1)/www/ui
	$(CP) $(CURDIR)/../dist/* $(1)/www/ui/
	$(INSTALL_DIR) $(1)/usr/share/rpcd/acl.d
	$(INSTALL_DATA) ./files/acl.json $(1)/usr/share/rpcd/acl.d/openwrt-ui.json
	$(INSTALL_DIR) $(1)/usr/libexec/rpcd
	$(INSTALL_BIN) ./files/owui $(1)/usr/libexec/rpcd/owui
endef

define Package/openwrt-ui/postinst
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] || /etc/init.d/rpcd reload
endef

$(eval $(call BuildPackage,openwrt-ui))
