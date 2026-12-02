// Starts vitest from the real-cased path of its install folder.
//
// VS Code terminals on Windows start in "d:\..." (lowercase drive letter), so `vitest` loads its CLI
// and worker files from file:///d:/..., while the `import ... from 'vitest'` in each test file is
// resolved to the real path, file:///D:/... Node treats those as two different modules, so the tests
// get a copy of the runner that was never set up and every file fails with
// "Cannot read properties of undefined (reading 'config')". Loading the CLI from the real path keeps
// both on one copy. On other platforms this is the same as running `vitest`.
import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const vitestDir = realpathSync.native(path.dirname(require.resolve('vitest/package.json')));

await import(pathToFileURL(path.join(vitestDir, 'vitest.mjs')).href);
