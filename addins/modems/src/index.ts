import { ADDIN_API, defineAddin } from '@openwrt-ui/sdk/addin';

const load = (name: keyof typeof import('./modem').protocols) => () => import('./modem').then((m) => m.protocols[name]);

export default defineAddin({
  id: 'modems',
  api: ADDIN_API,
  version: __OWUI_VERSION__,
  protocols: {
    '3g': { label: 'UMTS/GPRS/EV-DO', virtual: true, load: load('3g') },
    qmi: { label: 'QMI Cellular', virtual: true, load: load('qmi') },
    mbim: { label: 'MBIM Cellular', virtual: true, load: load('mbim') },
    ncm: { label: 'NCM', virtual: true, load: load('ncm') },
    modemmanager: { label: 'ModemManager', virtual: true, load: load('modemmanager') },
  },
});
