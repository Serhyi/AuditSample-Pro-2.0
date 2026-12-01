// The application version has one source: the "version" field of package.json,
// which is also what electron-builder stamps on the installer. Vite replaces
// __APP_VERSION__ at build time (see vite.config.ts and vitest.config.ts), so
// the number on screen cannot drift from the number of the build it came from.
declare const __APP_VERSION__: string;

export const APP_VERSION: string =
  typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0-dev';
