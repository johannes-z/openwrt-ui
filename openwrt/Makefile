# OpenWrt SDK / buildroot packages. Run `bun run build` in the repository root first; this packages ../dist and ../dist-addins.
include $(TOPDIR)/rules.mk

PKG_NAME:=openwrt-ui
PKG_VERSION:=0.7.0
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
	$(INSTALL_DIR) $(1)/usr/libexec/openwrt-ui
	$(INSTALL_BIN) ./files/addin $(1)/usr/libexec/openwrt-ui/addin
endef

define Package/openwrt-ui/postinst
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] || /etc/init.d/rpcd reload
endef

# Add-ins load only into the exact OpenWrt UI version they were built with.
define Package/openwrt-ui-addin-openvpn
  SECTION:=admin
  CATEGORY:=Administration
  TITLE:=OpenWrt UI add-in: OpenVPN interface form
  DEPENDS:=+openwrt-ui
  EXTRA_DEPENDS:=openwrt-ui (=$(VERSION))
  PKGARCH:=all
endef

define Package/openwrt-ui-addin-openvpn/description
  The OpenVPN protocol form of OpenWrt UI, installed on demand.
endef

define Package/openwrt-ui-addin-openvpn/install
	$(INSTALL_DIR) $(1)/www/ui/addins/openvpn
	$(CP) $(CURDIR)/../dist-addins/openvpn/* $(1)/www/ui/addins/openvpn/
	$(INSTALL_DIR) $(1)/usr/share/rpcd/acl.d
	$(INSTALL_DATA) $(CURDIR)/../addins/openvpn/acl.json $(1)/usr/share/rpcd/acl.d/openwrt-ui-addin-openvpn.json
endef

define Package/openwrt-ui-addin-openvpn/postinst
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] || /etc/init.d/rpcd reload
endef

define Package/openwrt-ui-addin-openvpn/postrm
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] || /etc/init.d/rpcd reload
endef

define Package/openwrt-ui-addin-tunnels
  SECTION:=admin
  CATEGORY:=Administration
  TITLE:=OpenWrt UI add-in: tunnel interface forms
  DEPENDS:=+openwrt-ui
  EXTRA_DEPENDS:=openwrt-ui (=$(VERSION))
  PKGARCH:=all
endef

define Package/openwrt-ui-addin-tunnels/description
  The GRE, GRETAP, IPIP, VTI, XFRM and VXLAN protocol forms of OpenWrt UI, installed on demand.
endef

define Package/openwrt-ui-addin-tunnels/install
	$(INSTALL_DIR) $(1)/www/ui/addins/tunnels
	$(CP) $(CURDIR)/../dist-addins/tunnels/* $(1)/www/ui/addins/tunnels/
	$(INSTALL_DIR) $(1)/usr/share/rpcd/acl.d
	$(INSTALL_DATA) $(CURDIR)/../addins/tunnels/acl.json $(1)/usr/share/rpcd/acl.d/openwrt-ui-addin-tunnels.json
endef

define Package/openwrt-ui-addin-tunnels/postinst
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] || /etc/init.d/rpcd reload
endef

define Package/openwrt-ui-addin-tunnels/postrm
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] || /etc/init.d/rpcd reload
endef

define Package/openwrt-ui-addin-modems
  SECTION:=admin
  CATEGORY:=Administration
  TITLE:=OpenWrt UI add-in: cellular modem interface forms
  DEPENDS:=+openwrt-ui
  EXTRA_DEPENDS:=openwrt-ui (=$(VERSION))
  PKGARCH:=all
endef

define Package/openwrt-ui-addin-modems/description
  The 3G, QMI, MBIM, NCM and ModemManager protocol forms of OpenWrt UI, installed on demand.
endef

define Package/openwrt-ui-addin-modems/install
	$(INSTALL_DIR) $(1)/www/ui/addins/modems
	$(CP) $(CURDIR)/../dist-addins/modems/* $(1)/www/ui/addins/modems/
	$(INSTALL_DIR) $(1)/usr/share/rpcd/acl.d
	$(INSTALL_DATA) $(CURDIR)/../addins/modems/acl.json $(1)/usr/share/rpcd/acl.d/openwrt-ui-addin-modems.json
endef

define Package/openwrt-ui-addin-modems/postinst
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] || /etc/init.d/rpcd reload
endef

define Package/openwrt-ui-addin-modems/postrm
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] || /etc/init.d/rpcd reload
endef

define Package/openwrt-ui-addin-ssl-vpn
  SECTION:=admin
  CATEGORY:=Administration
  TITLE:=OpenWrt UI add-in: SSL VPN interface forms
  DEPENDS:=+openwrt-ui
  EXTRA_DEPENDS:=openwrt-ui (=$(VERSION))
  PKGARCH:=all
endef

define Package/openwrt-ui-addin-ssl-vpn/description
  The OpenConnect, openfortivpn and VPNC protocol forms of OpenWrt UI, installed on demand.
endef

define Package/openwrt-ui-addin-ssl-vpn/install
	$(INSTALL_DIR) $(1)/www/ui/addins/ssl-vpn
	$(CP) $(CURDIR)/../dist-addins/ssl-vpn/* $(1)/www/ui/addins/ssl-vpn/
	$(INSTALL_DIR) $(1)/usr/share/rpcd/acl.d
	$(INSTALL_DATA) $(CURDIR)/../addins/ssl-vpn/acl.json $(1)/usr/share/rpcd/acl.d/openwrt-ui-addin-ssl-vpn.json
endef

define Package/openwrt-ui-addin-ssl-vpn/postinst
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] || /etc/init.d/rpcd reload
endef

define Package/openwrt-ui-addin-ssl-vpn/postrm
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] || /etc/init.d/rpcd reload
endef

define Package/openwrt-ui-addin-yggdrasil
  SECTION:=admin
  CATEGORY:=Administration
  TITLE:=OpenWrt UI add-in: Yggdrasil interface form
  DEPENDS:=+openwrt-ui
  EXTRA_DEPENDS:=openwrt-ui (=$(VERSION))
  PKGARCH:=all
endef

define Package/openwrt-ui-addin-yggdrasil/description
  The Yggdrasil protocol form of OpenWrt UI, installed on demand.
endef

define Package/openwrt-ui-addin-yggdrasil/install
	$(INSTALL_DIR) $(1)/www/ui/addins/yggdrasil
	$(CP) $(CURDIR)/../dist-addins/yggdrasil/* $(1)/www/ui/addins/yggdrasil/
	$(INSTALL_DIR) $(1)/usr/share/rpcd/acl.d
	$(INSTALL_DATA) $(CURDIR)/../addins/yggdrasil/acl.json $(1)/usr/share/rpcd/acl.d/openwrt-ui-addin-yggdrasil.json
endef

define Package/openwrt-ui-addin-yggdrasil/postinst
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] || /etc/init.d/rpcd reload
endef

define Package/openwrt-ui-addin-yggdrasil/postrm
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] || /etc/init.d/rpcd reload
endef

define Package/openwrt-ui-addin-extras
  SECTION:=admin
  CATEGORY:=Administration
  TITLE:=OpenWrt UI add-in: other interface forms
  DEPENDS:=+openwrt-ui
  EXTRA_DEPENDS:=openwrt-ui (=$(VERSION))
  PKGARCH:=all
endef

define Package/openwrt-ui-addin-extras/description
  The relay, external, Avahi IPv4LL, Homenet, Unet, Nebula and batman-adv protocol forms of OpenWrt UI, installed on demand.
endef

define Package/openwrt-ui-addin-extras/install
	$(INSTALL_DIR) $(1)/www/ui/addins/extras
	$(CP) $(CURDIR)/../dist-addins/extras/* $(1)/www/ui/addins/extras/
	$(INSTALL_DIR) $(1)/usr/share/rpcd/acl.d
	$(INSTALL_DATA) $(CURDIR)/../addins/extras/acl.json $(1)/usr/share/rpcd/acl.d/openwrt-ui-addin-extras.json
endef

define Package/openwrt-ui-addin-extras/postinst
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] || /etc/init.d/rpcd reload
endef

define Package/openwrt-ui-addin-extras/postrm
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] || /etc/init.d/rpcd reload
endef

$(eval $(call BuildPackage,openwrt-ui))
$(eval $(call BuildPackage,openwrt-ui-addin-openvpn))
$(eval $(call BuildPackage,openwrt-ui-addin-tunnels))
$(eval $(call BuildPackage,openwrt-ui-addin-modems))
$(eval $(call BuildPackage,openwrt-ui-addin-ssl-vpn))
$(eval $(call BuildPackage,openwrt-ui-addin-yggdrasil))
$(eval $(call BuildPackage,openwrt-ui-addin-extras))
