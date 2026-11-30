/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { prerender } from './scripts/prerender.js'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    // Writes a real HTML file per public route after the build. See
    // scripts/prerender.js for what that fixes and what it does not.
    prerender(),
  ],
  // JSX without importing React first. The React plugin does this for the
  // app's own files; saying it here as well covers the test files, which are
  // transformed by esbuild alone and would otherwise fail on `React is not
  // defined` at the first tag in a test.
  esbuild: {
    jsx: 'automatic',
  },
  // Sass compiles the invoice pages' scoped copy of Bootstrap
  // (src/pages/Dashboard/invoice/invoice.scss). Bootstrap 5.3's own source
  // still uses Sass features that newer Sass versions warn about; those
  // warnings are about Bootstrap's code, not ours, and would bury any real
  // message in the build log. Listed by name so a new kind of warning still
  // shows up.
  css: {
    preprocessorOptions: {
      scss: {
        quietDeps: true,
        silenceDeprecations: ['import', 'if-function', 'global-builtin', 'color-functions'],
      },
    },
  },
  server: {
    proxy: {
      // Forwards /api to Django in development. Going through the proxy means
      // the browser sees one origin, so the session and CSRF cookies are
      // first-party — no CORS preflight, no SameSite surprises.
      //
      // changeOrigin stays false so Django receives the address the browser is
      // really on (Host: localhost:<port>). Django then sees that a saved form
      // comes from its own site, on whatever port Vite picked. With true, a
      // signed-in user's every save was refused (403, "Origin checking
      // failed") as soon as port 5173 was taken and Vite moved to 5174.
      '/api': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: false,
      },
      // Django's own admin (the sidebar's "Django admin" link) and the
      // stylesheets and scripts it loads from /static/. .do/app.yaml sends the
      // same two paths to Django in production.
      '/admin': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: false,
      },
      '/static': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
      },
    },
  },
  // Vitest reads this file, so the tests get the same React plugin, aliases
  // and asset handling as the build. A separate vitest.config.js would be a
  // second copy of that to keep in step.
  test: {
    // The components under test touch document, localStorage and fetch.
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.js'],
    // Only our own tests. Without this the default pattern also walks
    // node_modules once anything in there ships a .test.js.
    include: ['src/**/*.{test,spec}.{js,jsx}'],
    css: false,
    // Twenty seconds, not the default five. These tests render real
    // components, wait on debounced requests and drive them through
    // userEvent, which types one character at a time — and they run in
    // parallel workers. On a machine doing anything else, five seconds is
    // reached by a test that would have passed, and the failure says
    // "timed out" rather than what was actually missing. It has to stay
    // comfortably above asyncUtilTimeout in src/test/setup.js: when a query
    // gives up first, the error names the element it could not find.
    testTimeout: 20000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      // The interesting numbers are for logic, not for the route table or
      // the entry point.
      exclude: ['src/main.jsx', 'src/test/**', 'src/data/**', '**/*.config.js'],
      // A ratchet, not a target.
      //
      // These sit just under what the suite covers today, so `npm run
      // coverage` passes now and fails when a change removes tests or lands a
      // substantial untested module. They are deliberately not round numbers
      // and deliberately not aspirational: a threshold set above the real
      // figure is a failing build that everyone learns to ignore, which is
      // worse than no threshold.
      //
      // Raise them when the real figure rises. The line to beat is printed by
      // the run itself.
      // A couple of points of headroom under the measured figure rather than
      // a hair: v8 coverage moves slightly between runs, and a threshold set
      // to the exact number fails on the run where it does.
      thresholds: {
        statements: 34,
        lines: 34,
        functions: 46,
        branches: 69,
      },
    },
  },
})
