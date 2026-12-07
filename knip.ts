import { existsSync, readFileSync } from 'node:fs';
import type { KnipConfig } from 'knip';

// Native plugins have no JavaScript import, so Knip cannot see them. Leave the
// unused-dependency check to Capacitor for any installed package that Capacitor
// itself would treat as a plugin: its package.json has a `capacitor` field, or
// it ships a Cordova plugin.xml (see resolvePlugin in @capacitor/cli). This does
// not depend on how capacitor.config.ts builds includePlugins, on local ad
// settings, or on generated android/ and ios/ folders.
const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');
const manifest = JSON.parse(read('./package.json')) as {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};
const isNativePlugin = (name: string) => {
  try {
    const meta = JSON.parse(read(`./node_modules/${name}/package.json`)) as {
      capacitor?: unknown;
    };
    return Boolean(meta.capacitor) ||
      existsSync(new URL(`./node_modules/${name}/plugin.xml`, import.meta.url));
  } catch {
    return false;
  }
};
const nativePlugins = Object.keys({
  ...manifest.dependencies,
  ...manifest.devDependencies,
}).filter(isNativePlugin);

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
    ...nativePlugins,
  ],
  ignoreExportsUsedInFile: true,
  ignoreIssues: {
    'src/hooks/index.ts': ['exports'],
  },
};

export default config;
