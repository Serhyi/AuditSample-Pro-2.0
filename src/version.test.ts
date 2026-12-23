import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import * as path from 'path';
import { APP_VERSION } from './version';
import { ua } from './locales/ua';
import { en } from './locales/en';

const root = path.resolve(__dirname, '..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf-8');
const packageVersion = JSON.parse(read('package.json')).version as string;

describe('the version number has one source', () => {
  it('reaches the build through package.json', () => {
    expect(APP_VERSION).toBe(packageVersion);
    expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('is what both locales show', () => {
    expect(ua.appVersion).toBe(`ВЕРСІЯ ${packageVersion}`);
    expect(en.appVersion).toBe(`VERSION ${packageVersion}`);
  });

  it('matches the application metadata', () => {
    // metadata.json is plain JSON with no build step, so only a test keeps it
    // from drifting away from package.json.
    expect(JSON.parse(read('metadata.json')).version).toBe(packageVersion);
  });

  it('matches the lockfile', () => {
    // npm writes the version into package-lock.json in two places, and a bump
    // made by hand reaches neither. Release 2.0.5 shipped with the lock still
    // on the previous version and needed a follow-up commit to catch up.
    const lock = JSON.parse(read('package-lock.json'));
    expect(lock.version).toBe(packageVersion);
    expect(lock.packages[''].version).toBe(packageVersion);
  });

  it('matches the version the license generator stamps', () => {
    // license-manager.html is opened straight from disk and never bundled,
    // so its constant is maintained by hand - and checked here.
    const generator = read('license-manager.html');
    const stamped = generator.match(/const LICENSE_PAYLOAD_VERSION = '([^']+)'/)?.[1];
    expect(stamped).toBe(packageVersion);
    // and the payload must use the constant rather than a literal
    expect(generator).toContain('version: LICENSE_PAYLOAD_VERSION');
  });
});
