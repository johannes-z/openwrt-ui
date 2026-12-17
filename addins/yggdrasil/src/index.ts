import { ADDIN_API, defineAddin } from '@openwrt-ui/sdk/addin';

export default defineAddin({
  id: 'yggdrasil',
  api: ADDIN_API,
  version: __OWUI_VERSION__,
  protocols: {
    yggdrasil: {
      label: 'Yggdrasil Network',
      virtual: true,
      load: () => import('./yggdrasil').then((m) => m.yggdrasil),
    },
  },
});
