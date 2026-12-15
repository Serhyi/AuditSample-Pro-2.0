// Guard for `npm run dist` on Windows.
//
// package.json sets build.forceCodeSigning, so every Windows build is a signed
// release. It must go through scripts/release-win.ps1, which checks the
// console is elevated (SimplySign hangs otherwise), that the certificate and
// its private key are present, points electron-builder at the signtool proven
// to work (SIGNTOOL_PATH), and verifies every shipped .exe afterwards. Run
// directly - e.g. from the VS Code terminal - electron-builder silently falls
// back to its cached signtool and nothing is verified, so stop before the
// build instead of minutes into it.

const fs = require('fs');

/** Returns the reason the build must not start, or null when it may. */
function checkReleaseEnv(env, platform, fileExists = fs.existsSync) {
  if (platform !== 'win32') return null;
  if (env.AUDITSAMPLE_RELEASE !== '1') {
    return 'not started by scripts/release-win.ps1';
  }
  if (!env.SIGNTOOL_PATH || !fileExists(env.SIGNTOOL_PATH)) {
    return `SIGNTOOL_PATH does not point to signtool.exe (${env.SIGNTOOL_PATH || 'not set'})`;
  }
  return null;
}

module.exports = { checkReleaseEnv };

if (require.main === module) {
  const reason = checkReleaseEnv(process.env, process.platform);
  if (reason) {
    console.error([
      '',
      `Signed Windows build refused: ${reason}.`,
      'Підписана збірка запускається лише скриптом релізу:',
      '  1. SimplySign Desktop -> Connect;',
      '  2. PowerShell "Запуск від імені адміністратора" (не термінал VS Code);',
      '  3. npm run release:win',
      'Див. docs/RELEASE.md.',
      ''
    ].join('\n'));
    process.exit(1);
  }
}
