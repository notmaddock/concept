import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import { devtools } from '@tanstack/devtools-vite'

import { tanstackStart } from '@tanstack/react-start/plugin/vite'

import viteReact, { reactCompilerPreset } from '@vitejs/plugin-react'
import babel from '@rolldown/plugin-babel'
import tailwindcss from '@tailwindcss/vite'
import svgr from 'vite-plugin-svgr'
import { cloudflare } from '@cloudflare/vite-plugin'
import { changelogPlugin } from './scripts/changelog-plugin.ts'

const { version } = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf8'),
) as { version: string }

const config = defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(version),
  },
  resolve: { tsconfigPaths: true },
  optimizeDeps: { include: ['katex', 'beautiful-mermaid'] },
  environments: {
    client: {
      build: {
        rolldownOptions: {
          output: {
            codeSplitting: {
              groups: [
                {
                  name: 'react-runtime',
                  test: /[\\/]node_modules[\\/](?:react|react-dom|scheduler)[\\/]/,
                },
              ],
            },
          },
        },
      },
    },
  },
  build: {
    rolldownOptions: {
      // Timing diagnostics depend on machine load; opt in when profiling builds.
      checks: { bundlerTimings: process.env.PROFILE_BUILD === '1' },
    },
  },
  plugins: [
    changelogPlugin(),
    devtools(),
    tailwindcss(),
    tanstackStart(),
    viteReact(),
    babel({ presets: [reactCompilerPreset()] }),
    svgr(),
    cloudflare({
      viteEnvironment: {
        name: 'ssr',
      },
    }),
  ],
})

export default config
