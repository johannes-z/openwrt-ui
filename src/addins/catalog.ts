// The add-ins published with each release; scripts/acl.test.ts checks this list against addins/ and the ACL grants.
export interface CatalogEntry {
  id: string;
  title: string;
  description: string;
  // Protocol names the add-in provides a form for, with their labels.
  protocols: Record<string, string>;
  // Approximate size on the router.
  sizeKb: number;
}

export const CATALOG: readonly CatalogEntry[] = [
  {
    id: 'openvpn',
    title: 'OpenVPN',
    description:
      'Interface form for OpenVPN (like luci-proto-openvpn): every option of the openvpn package, a raw .ovpn config file, certificate upload and key generation.',
    protocols: { openvpn: 'OpenVPN' },
    sizeKb: 30,
  },
  {
    id: 'tunnels',
    title: 'Tunnels',
    description:
      'Interface forms for GRE, GRETAP, IPIP, VTI, XFRM and VXLAN tunnels (like luci-proto-gre, -ipip, -vti, -xfrm and -vxlan), including VXLAN peers.',
    protocols: {
      gre: 'GRE tunnel over IPv4',
      gretap: 'GRETAP tunnel over IPv4',
      grev6: 'GRE tunnel over IPv6',
      grev6tap: 'GRETAP tunnel over IPv6',
      ipip: 'IPv4-in-IPv4 (RFC2003)',
      vti: 'VTI',
      xfrm: 'IPsec XFRM',
      vxlan: 'VXLAN (RFC7348)',
      vxlan6: 'VXLANv6 (RFC7348)',
    },
    sizeKb: 12,
  },
  {
    id: 'modems',
    title: 'Cellular modems',
    description:
      'Interface forms for 3G/UMTS, QMI, MBIM, NCM and ModemManager modems (like luci-proto-3g, -qmi, -mbim, -ncm and -modemmanager), with modem device suggestions.',
    protocols: {
      '3g': 'UMTS/GPRS/EV-DO',
      qmi: 'QMI Cellular',
      mbim: 'MBIM Cellular',
      ncm: 'NCM',
      modemmanager: 'ModemManager',
    },
    sizeKb: 11,
  },
  {
    id: 'ssl-vpn',
    title: 'SSL VPN clients',
    description:
      'Interface forms for OpenConnect, openfortivpn and VPNC (like luci-proto-openconnect, -openfortivpn and -vpnc), with certificate upload.',
    protocols: {
      openconnect: 'OpenConnect',
      openfortivpn: 'OpenFortivpn',
      vpnc: 'VPNC (CISCO 3000 (and others) VPN)',
    },
    sizeKb: 9,
  },
  {
    id: 'yggdrasil',
    title: 'Yggdrasil',
    description:
      'Interface form for the Yggdrasil mesh network (like luci-proto-yggdrasil): keys, peers, multicast interfaces and yggdrasil-jumper.',
    protocols: { yggdrasil: 'Yggdrasil Network' },
    sizeKb: 7,
  },
  {
    id: 'extras',
    title: 'Other protocols',
    description:
      'Interface forms for relay bridges, externally managed interfaces, Avahi IPv4LL, Homenet, Unet, Nebula and batman-adv (like the matching luci-proto-* packages).',
    protocols: {
      relay: 'Relay bridge',
      external: 'Externally managed interface',
      autoip: 'Avahi IPv4LL',
      hnet: 'Automatic Homenet (HNCP)',
      unet: 'Unet',
      nebula: 'Nebula Network',
      batadv: 'Batman Device',
      batadv_hardif: 'Batman Interface',
      batadv_vlan: 'Batman VLAN Interface',
    },
    sizeKb: 10,
  },
];

// Installs and removes add-ins on the router (openwrt/files/addin); the ACL grants exactly one command line per action and id.
export const ADDIN_HELPER = '/usr/libexec/openwrt-ui/addin';

export const protocolProvider = (proto: string) => CATALOG.find((c) => Object.hasOwn(c.protocols, proto));
