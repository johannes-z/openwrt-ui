import type { Route } from '../app/routes';
import type { ProtoDef } from '../features/network/protocols/types';

// Raised on incompatible changes to this contract; add-ins bundle the value they were built against.
export const ADDIN_API = 1;

export interface AddinProtocol {
  label: string;
  // Tunnels and VPNs create their own device, so the interface editor hides the device selector.
  virtual?: true;
  load: () => Promise<ProtoDef>;
}

export interface AddinRoute extends Route {
  // Title of the existing menu group the page is listed in, e.g. "Network".
  group: string;
}

export interface Addin {
  id: string;
  api: number;
  // The OpenWrt UI version the add-in was built with; it loads only into that exact version.
  version: string;
  protocols?: Record<string, AddinProtocol>;
  routes?: AddinRoute[];
}

export const defineAddin = (addin: Addin): Addin => addin;
