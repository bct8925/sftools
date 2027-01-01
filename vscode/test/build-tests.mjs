// Bundles the extension-host tests (test/suite/*.test.ts) to out/test/suite for mocha.
import { build } from 'esbuild';
import { readdirSync, rmSync } from 'fs';
import { dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const here = dirname(fileURLToPath(import.meta.url));
const suiteDir = resolve(here, 'suite');
const outdir = resolve(here, '..', 'out', 'test', 'suite');

rmSync(outdir, { recursive: true, force: true });
await build({
    entryPoints: readdirSync(suiteDir)
        .filter(file => file.endsWith('.ts'))
        .map(file => resolve(suiteDir, file)),
    outdir,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    // Provided by VS Code, and loaded from node_modules at run time
    external: ['vscode', 'mocha'],
    sourcemap: true,
    logLevel: 'warning',
});
