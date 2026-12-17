import { ADDIN_API, defineAddin } from '@openwrt-ui/sdk/addin';

const load = (name: keyof typeof import('./extras').protocols) => () =>
  import('./extras').then((m) => m.protocols[name]);

export default defineAddin({
  id: 'extras',
  api: ADDIN_API,
  version: __OWUI_VERSION__,
  protocols: {
    relay: { label: 'Relay bridge', virtual: true, load: load('relay') },
    external: { label: 'Externally managed interface', virtual: true, load: load('external') },
    autoip: { label: 'Avahi IPv4LL', load: load('autoip') },
    hnet: { label: 'Automatic Homenet (HNCP)', load: load('hnet') },
    unet: { label: 'Unet', virtual: true, load: load('unet') },
    nebula: { label: 'Nebula Network', virtual: true, load: load('nebula') },
    batadv: { label: 'Batman Device', virtual: true, load: load('batadv') },
    batadv_hardif: { label: 'Batman Interface', load: load('batadv_hardif') },
    batadv_vlan: { label: 'Batman VLAN Interface', virtual: true, load: load('batadv_vlan') },
  },
});
