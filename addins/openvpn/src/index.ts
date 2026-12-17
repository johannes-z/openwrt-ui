import { ADDIN_API, defineAddin } from '@openwrt-ui/sdk/addin';

export default defineAddin({
  id: 'openvpn',
  api: ADDIN_API,
  version: __OWUI_VERSION__,
  protocols: {
    openvpn: { label: 'OpenVPN', virtual: true, load: () => import('./openvpn').then((m) => m.openvpn) },
  },
});
