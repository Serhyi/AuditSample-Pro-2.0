import { describe, it, expect } from 'vitest';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { checkReleaseEnv } = require('./check-release-env.cjs');

const signtool = 'C:\\Program Files (x86)\\Windows Kits\\10\\bin\\10.0.28000.0\\x64\\signtool.exe';
const exists = (p: string) => p === signtool;

describe('npm run dist guard', () => {
  it('refuses a Windows build not started by release-win.ps1', () => {
    // The reported case: `npm run dist` from the VS Code terminal.
    expect(checkReleaseEnv({}, 'win32', exists)).toMatch(/release-win\.ps1/);
    // SIGNTOOL_PATH set globally is not enough without the script's checks.
    expect(checkReleaseEnv({ SIGNTOOL_PATH: signtool }, 'win32', exists)).toMatch(/release-win\.ps1/);
  });

  it('refuses when the signtool path is missing or wrong', () => {
    expect(checkReleaseEnv({ AUDITSAMPLE_RELEASE: '1' }, 'win32', exists)).toMatch(/not set/);
    expect(checkReleaseEnv({ AUDITSAMPLE_RELEASE: '1', SIGNTOOL_PATH: 'C:\\old\\signtool.exe' }, 'win32', exists))
      .toMatch(/does not point/);
  });

  it('lets the release script through', () => {
    expect(checkReleaseEnv({ AUDITSAMPLE_RELEASE: '1', SIGNTOOL_PATH: signtool }, 'win32', exists)).toBeNull();
  });

  it('does not affect builds on other platforms', () => {
    expect(checkReleaseEnv({}, 'darwin', exists)).toBeNull();
    expect(checkReleaseEnv({}, 'linux', exists)).toBeNull();
  });
});
