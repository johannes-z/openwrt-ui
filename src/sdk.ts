// Built as sdk.js so add-ins share the app's Preact; only the Preact API the app keeps, so the shell stays tree-shaken.
export type { ComponentChildren, ComponentType, JSX } from 'preact';
export { useEffect, useId, useMemo, useRef, useState } from 'preact/hooks';
export { Fragment, jsx, jsxs } from 'preact/jsx-runtime';

export * from './ui/kit';
export { attempt, notify } from './ui/toast';

export * from './lib/access';
export { devices } from './lib/device';
export * from './lib/draft';
export * from './lib/features';
export * from './lib/hooks';
export * from './lib/net';
export {
  call,
  errorText,
  exec,
  type ExecResult,
  isUbusMissing,
  readFile,
  RpcError,
  UBUS_METHOD_NOT_FOUND,
  UBUS_NO_DATA,
  UBUS_NOT_FOUND,
  UBUS_PERMISSION_DENIED,
  writeFile,
} from './lib/rpc';
export * as uci from './lib/uci';

export * from './features/network/protocols/datatypes';
export * from './features/network/protocols/fields';
export * from './features/network/protocols/files';
export * from './features/network/protocols/SubSections';
export { keepaliveErrors } from './features/network/protocols/keepalive';
export { type ModemKind, useModemDevices } from './features/network/protocols/modem-devices';
export { KeepaliveOptions, PapChap } from './features/network/protocols/pppfields';
export type { Draft, ProtoDef, ProtoErrors, ProtoFormProps } from './features/network/protocols/types';

export * from './addins/types';
