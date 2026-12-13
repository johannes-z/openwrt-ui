import { defineConfig, type UserConfig } from 'vite';
import preact from '@preact/preset-vite';
import { mockUbus } from './mock/plugin.ts';

export default defineConfig(({ command, mode }) => {
  if (command === 'serve' && mode !== 'mock' && !process.env.ROUTER) {
    console.warn('No backend: /ubus is not available. Use `bun run mock`, or set ROUTER=http://<router-ip>.');
  }
  return config(mode);
});

const config = (mode: string): UserConfig => ({
  base: './',
  plugins: [preact(), mode === 'mock' && mockUbus()],
  server: mode === 'mock' ? {} : { proxy: routerProxy(process.env.ROUTER) },
  build: {
    target: 'es2020',
    cssCodeSplit: false,
    modulePreload: false,
    reportCompressedSize: true,
    rollupOptions: {
      output: {
        entryFileNames: 'app.[hash].js',
        chunkFileNames: '[name].[hash].js',
        assetFileNames: '[name].[hash][extname]',
        // Shared helpers go into one chunk; many tiny files cost more round trips than bytes on a router.
        manualChunks: (id) => (/[\\/]src[\\/](lib|ui)[\\/]/.test(id) ? 'common' : undefined),
      },
    },
  },
});

// `ROUTER=http://192.168.1.1 bun dev` develops against real hardware through the router's own /ubus endpoint.
function routerProxy(target: string | undefined) {
  if (!target) return undefined;
  return { '/ubus': { target, changeOrigin: true }, '/cgi-bin': { target, changeOrigin: true } };
}
