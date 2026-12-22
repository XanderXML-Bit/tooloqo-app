import type { KnipConfig } from 'knip';

// Required lint checks unused files, exports and types only. Unused-dependency
// checking is left out: native Capacitor plugins have no JavaScript import, and
// Knip cannot match how the Capacitor CLI resolves them in every install layout.
const config: KnipConfig = {
  entry: [
    // Hand-run verification scripts, in either module extension.
    'scripts/**/*.mjs',
    'scripts/verify-*.{js,mjs}',
    // Run by its own Vitest config, and a helper a test starts as a child process.
    'scripts/pdf-raster/downloads.test.jsx',
    'tests/fixtures/pdf-merge/read-pages.mjs',
    // Dev-only bridge, documented in README.md.
    'src/api/index.ts',
  ],
  ignore: [
    'src/components/tools/pdf/index.ts',
    'src/components/ui/index.ts',
    'src/config/index.ts',
    'src/services/index.ts',
    'src/utils/index.ts',
  ],
  ignoreExportsUsedInFile: true,
  ignoreIssues: {
    'src/hooks/index.ts': ['exports'],
  },
};

export default config;
