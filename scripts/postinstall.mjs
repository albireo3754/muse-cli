// Builds the native Accessibility helper after install. A missing Swift toolchain must not
// fail the install: read-only diagnostics still work, and the helper can be built later.
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

if (process.platform !== 'darwin') {
  console.warn('muse-cli: the native helper only builds on macOS. Skipped.');
} else {
  const result = spawnSync(process.execPath, [join(root, 'scripts', 'build-native.mjs')], { stdio: 'inherit' });
  if (result.status !== 0) {
    console.warn('muse-cli: could not build the native helper. Install the Xcode Command Line Tools');
    console.warn('      (xcode-select --install), then run "npm run build:native" in ' + root);
  }
}
