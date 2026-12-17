import { ADDIN_API, defineAddin } from '@openwrt-ui/sdk/addin';

const load = (name: keyof typeof import('./sslvpn').protocols) => () =>
  import('./sslvpn').then((m) => m.protocols[name]);

export default defineAddin({
  id: 'ssl-vpn',
  api: ADDIN_API,
  version: __OWUI_VERSION__,
  protocols: {
    openconnect: { label: 'OpenConnect', virtual: true, load: load('openconnect') },
    openfortivpn: { label: 'OpenFortivpn', virtual: true, load: load('openfortivpn') },
    vpnc: { label: 'VPNC (CISCO 3000 (and others) VPN)', virtual: true, load: load('vpnc') },
  },
});
