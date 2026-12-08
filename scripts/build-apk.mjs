import { spawnSync } from 'node:child_process';
import { mkdirSync, copyFileSync, readdirSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
const win = process.platform === 'win32';
const keystore = process.env.CLASSNOW_RELEASE_KEYSTORE;
const password = process.env.CLASSNOW_RELEASE_PASSWORD;
const alias = process.env.CLASSNOW_RELEASE_ALIAS || 'classnow-release';
if (Boolean(keystore) !== Boolean(password)) {
  throw new Error('Set both CLASSNOW_RELEASE_KEYSTORE and CLASSNOW_RELEASE_PASSWORD to sign the APK.');
}
function run(command, args, cwd = process.cwd()) {
  const r = spawnSync(command, args, { cwd, stdio: 'inherit', shell: win });
  if (r.status !== 0) process.exit(r.status || 1);
}
run('node', ['scripts/prepare-ocr.mjs']);
run(win ? 'npx.cmd' : 'npx', ['expo','prebuild','--platform','android']);
const gradleArgs = [':app:assembleRelease'];
if (process.env.CLASSNOW_BUILD_OFFLINE === '1') gradleArgs.push('--offline');
run(win ? 'gradlew.bat' : './gradlew', gradleArgs, resolve('android'));
mkdirSync('dist', { recursive: true });
const input = 'android/app/build/outputs/apk/release/app-release.apk';
const output = keystore ? 'dist/ClassNow.apk' : 'dist/ClassNow-debug-signed.apk';
if (keystore) {
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  if (!sdk) throw new Error('Set ANDROID_HOME to the Android SDK to sign the APK.');
  const buildTools = resolve(sdk, 'build-tools');
  const apksigner = readdirSync(buildTools).sort((left, right) => right.localeCompare(left, undefined, { numeric: true }))
    .map(version => resolve(buildTools, version, win ? 'apksigner.bat' : 'apksigner'))
    .find(path => existsSync(path));
  if (!apksigner) throw new Error('Install Android SDK Build Tools to sign the APK.');
  const signer = win ? `"${apksigner}"` : apksigner;
  const keyPath = win ? `"${resolve(keystore)}"` : resolve(keystore);
  run(signer, ['sign', '--ks', keyPath, '--ks-key-alias', alias, '--ks-pass', 'env:CLASSNOW_RELEASE_PASSWORD', '--out', output, input]);
  run(signer, ['verify', '--verbose', '--print-certs', output]);
} else {
  copyFileSync(input, output);
}
console.log(`\nAPK: ${output}`);
