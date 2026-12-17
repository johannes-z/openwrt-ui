import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin, type UserConfig } from 'vite';
import preact from '@preact/preset-vite';
import { mockUbus } from './mock/plugin.ts';
import pkg from './package.json' with { type: 'json' };

const local = (path: string) => fileURLToPath(new URL(path, import.meta.url));

// The installers compare these files to tell whether an installed add-in matches the installed core.
export const versionFile = (): Plugin => ({
  name: 'owui-version',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'version', source: `${pkg.version}\n` });
  },
});

// Shared with scripts/build-addins.ts: add-ins see the same SDK and version as the app they are built with.
export const shared = {
  define: { __OWUI_VERSION__: JSON.stringify(pkg.version) },
  alias: [
    { find: /^@openwrt-ui\/sdk$/, replacement: local('./src/sdk.ts') },
    { find: /^@openwrt-ui\/sdk\/addin$/, replacement: local('./src/addins/types.ts') },
  ],
};

export default defineConfig(({ command, mode }) => {
  if (command === 'serve' && mode !== 'mock' && !process.env.ROUTER) {
    console.warn('No backend: /ubus is not available. Use `bun run mock`, or set ROUTER=http://<router-ip>.');
  }
  return config(mode);
});

const config = (mode: string): UserConfig => ({
  base: './',
  plugins: [preact(), versionFile(), mode === 'mock' && mockUbus()],
  define: shared.define,
  resolve: { alias: shared.alias },
  server: mode === 'mock' ? {} : { proxy: routerProxy(process.env.ROUTER) },
  build: {
    cssCodeSplit: false,
    // Pages share small chunks; preloading fetches a page's whole import tree in one round instead of a waterfall.
    modulePreload: { polyfill: false },
    reportCompressedSize: true,
    rollupOptions: {
      // sdk.js is loaded only by add-ins; it re-exports the app's own chunks, so both share one Preact instance.
      input: { index: local('./index.html'), sdk: local('./src/sdk.ts') },
      preserveEntrySignatures: 'exports-only',
      output: {
        // Add-ins import ../../sdk.js, so its name must not change between builds.
        entryFileNames: (chunk) => (chunk.name === 'sdk' ? 'sdk.js' : 'app.[hash].js'),
        chunkFileNames: '[name].[hash].js',
        assetFileNames: '[name].[hash][extname]',
        // Dependencies join the shell's chunk; shared code a page needs is split by its importers, not forced into the shell.
        manualChunks: (id) => (/node_modules|[\\/]src[\\/](app[\\/]|main\.tsx)/.test(id) ? 'app' : undefined),
      },
    },
  },
});

// `ROUTER=http://192.168.1.1 bun dev` develops against real hardware through the router's own /ubus endpoint.
function routerProxy(target: string | undefined) {
  if (!target) return undefined;
  return { '/ubus': { target, changeOrigin: true }, '/cgi-bin': { target, changeOrigin: true } };
}
