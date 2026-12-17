// Builds add-ins from addins/<id> to dist-addins/<id>/index.js: all, or only those named, e.g. `bun scripts/build-addins.ts openvpn`.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import preact from '@preact/preset-vite';
import { build } from 'vite';
import { shared, versionFile } from '../vite.config.ts';

const ROOT = join(import.meta.dirname, '..');
export const ADDINS_DIR = join(ROOT, 'addins');
export const OUT_DIR = join(ROOT, 'dist-addins');

// Provided by the app's sdk.js at runtime; '@openwrt-ui/sdk/addin' is bundled so the add-in keeps the API it was built for.
const EXTERNAL = ['preact/jsx-runtime', '@openwrt-ui/sdk'];
// sdk.js re-exports only the Preact API the app itself keeps, so add-ins must import through the type-checked SDK.
const FORBIDDEN = ['preact', 'preact/hooks'];
// Every add-in chunk sits directly in /www/ui/addins/<id>/, next to the app in /www/ui.
const SDK_PATH = '../../sdk.js';

export const addinIds = () =>
  readdirSync(ADDINS_DIR, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();

async function buildAddin(id: string) {
  await build({
    configFile: false,
    root: ROOT,
    logLevel: 'warn',
    plugins: [preact(), versionFile()],
    define: shared.define,
    resolve: { alias: shared.alias.filter((a) => !EXTERNAL.some((e) => a.find.test(e))) },
    build: {
      outDir: join(OUT_DIR, id),
      emptyOutDir: true,
      reportCompressedSize: false,
      lib: { entry: join(ADDINS_DIR, id, 'src', 'index.ts'), formats: ['es'], fileName: () => 'index.js' },
      rollupOptions: {
        external: (source) => {
          if (FORBIDDEN.includes(source))
            throw new Error(`Add-in ${id} imports '${source}'; import it from '@openwrt-ui/sdk'`);
          return EXTERNAL.includes(source);
        },
        output: {
          paths: Object.fromEntries(EXTERNAL.map((e) => [e, SDK_PATH])),
          chunkFileNames: '[name].[hash].js',
          // Vite keeps whitespace in ES libraries for downstream bundlers; add-ins are served as they are.
          minify: true,
        },
      },
    },
  });
}

if (import.meta.main) {
  const ids = process.argv.slice(2);
  for (const id of ids.length ? ids : addinIds()) {
    await buildAddin(id);
    console.log(`Built add-in ${id} -> ${join('dist-addins', id)}`);
  }
}
