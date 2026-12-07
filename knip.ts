import type { KnipConfig } from 'knip';
import capacitorConfig from './capacitor.config.ts';

// Native-only Capacitor plugins have no JavaScript import, so Knip cannot see
// them. Capacitor reads each platform's includePlugins, but Knip's Capacitor
// plugin reads only the top-level list until the gitignored platform folders
// exist. Take the names from the same config so a fresh checkout agrees with
// `cap sync`.
const nativePlugins = [
  ...(capacitorConfig.includePlugins ?? []),
  ...(capacitorConfig.android?.includePlugins ?? []),
  ...(capacitorConfig.ios?.includePlugins ?? []),
];

const config: KnipConfig = {
  entry: [
    // Hand-run verification scripts, in either module extension.
    'scripts/**/*.mjs',
    'scripts/verify-*.{js,mjs}',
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
  ignoreDependencies: [
    // Platform runtimes, used by `cap add` and native builds.
    '@capacitor/android',
    '@capacitor/ios',
    ...new Set(nativePlugins),
  ],
  ignoreExportsUsedInFile: true,
  ignoreIssues: {
    'src/hooks/index.ts': ['exports'],
  },
};

export default config;
