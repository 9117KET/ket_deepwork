import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * Stamps every production build with an id, twice: compiled into the bundle as
 * `__BUILD_ID__`, and written to `/version.json`. An open page compares the two
 * to learn that a newer build is live and reloads itself
 * (`src/update/autoUpdate.ts`).
 *
 * The id is the commit Vercel is building, so it names what is deployed; a
 * local build falls back to the build time. Under the dev server it is "dev",
 * which switches the updater off.
 */
function buildVersion(): Plugin {
  let id = 'dev'
  return {
    name: 'deepblock-build-version',
    config(_config, { command }) {
      if (command === 'build') {
        const sha = process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 12)
        // The time is appended so a redeploy of the same commit is still a new build.
        id = `${sha ?? 'local'}-${Date.now().toString(36)}`
      }
      return { define: { __BUILD_ID__: JSON.stringify(id) } }
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ id }) })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), buildVersion()],
})
