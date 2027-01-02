import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version: string
}

const BRIDGE_DEV_PROXY = {
  '/ws': {
    target: 'ws://127.0.0.1:8765',
    ws: true,
  },
  '/api': {
    target: 'http://127.0.0.1:8765',
  },
}

// https://vite.dev/config/
export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  server: {
    proxy: BRIDGE_DEV_PROXY,
  },
  preview: {
    proxy: BRIDGE_DEV_PROXY,
  },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'vendor-react',
              test: /[\\/]node_modules[\\/](?:react|react-dom|scheduler|zustand|clsx|tailwind-merge)[\\/]/,
              priority: 40,
            },
            {
              name: 'vendor-motion',
              test: /[\\/]node_modules[\\/](?:framer-motion|motion-dom|motion-utils)[\\/]/,
              priority: 35,
            },
            {
              name: 'vendor-recharts',
              test: /[\\/]node_modules[\\/](?:recharts|victory-vendor|d3-[^\\/]+|@reduxjs[\\/]toolkit|redux|react-redux|immer|reselect|decimal\.js-light|es-toolkit|eventemitter3|tiny-invariant|use-sync-external-store)[\\/]/,
              priority: 30,
            },
          ],
        },
      },
    },
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['apple-touch-icon.png', 'logo.svg'],
      workbox: {
        globIgnores: ['**/firmware/**'],
        navigateFallbackDenylist: [/^\/api\//, /^\/ws(?:\/|$|\?)/, /^\/firmware\//],
      },
      manifest: {
        name: 'OpenSerial Studio',
        short_name: 'OpenSerial',
        description:
          'Browser serial workbench with live telemetry, FFT, 2.4 GHz Wi-Fi/BLE analyzer, virtual UART shield, framebuffer, web flasher, and MCP bridge.',
        theme_color: '#08090b',
        background_color: '#08090b',
        display: 'standalone',
        icons: [
          {
            src: 'pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'pwa-maskable-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
    }),
  ],
})
