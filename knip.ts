import { readFileSync } from 'node:fs';
import type { KnipConfig } from 'knip';

// Native-only Capacitor plugins have no JavaScript import, so Knip cannot see
// them. Capacitor reads each platform's includePlugins, and capacitor.config.ts
// adds some plugins only when local ad settings exist. Count every installed
// package that capacitor.config.ts names, in any branch, so lint gives the same
// answer with or without those settings. Import lines are skipped.
const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');
const manifest = JSON.parse(read('./package.json')) as {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};
const installed = new Set(
  Object.keys({ ...manifest.dependencies, ...manifest.devDependencies }),
);
const capacitorSource = read('./capacitor.config.ts')
  .split('\n')
  .filter((line) => !/^\s*import\s/.test(line))
  .join('\n');
const nativePlugins = [...capacitorSource.matchAll(/['"`]([^'"`\s]+)['"`]/g)]
  .map((match) => match[1])
  .filter((name) => installed.has(name));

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
