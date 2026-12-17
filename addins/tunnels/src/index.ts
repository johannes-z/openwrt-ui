import { ADDIN_API, defineAddin } from '@openwrt-ui/sdk/addin';

const load = (name: keyof typeof import('./tunnel').protocols) => () =>
  import('./tunnel').then((m) => m.protocols[name]);

export default defineAddin({
  id: 'tunnels',
  api: ADDIN_API,
  version: __OWUI_VERSION__,
  protocols: {
    gre: { label: 'GRE tunnel over IPv4', virtual: true, load: load('gre') },
    gretap: { label: 'GRETAP tunnel over IPv4', virtual: true, load: load('gretap') },
    grev6: { label: 'GRE tunnel over IPv6', virtual: true, load: load('grev6') },
    grev6tap: { label: 'GRETAP tunnel over IPv6', virtual: true, load: load('grev6tap') },
    ipip: { label: 'IPv4-in-IPv4 (RFC2003)', virtual: true, load: load('ipip') },
    vti: { label: 'VTI', virtual: true, load: load('vti') },
    xfrm: { label: 'IPsec XFRM', virtual: true, load: load('xfrm') },
    vxlan: { label: 'VXLAN (RFC7348)', virtual: true, load: load('vxlan') },
    vxlan6: { label: 'VXLANv6 (RFC7348)', virtual: true, load: load('vxlan6') },
  },
});
