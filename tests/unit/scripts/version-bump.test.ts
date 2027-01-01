/**
 * Tests for scripts/lib/version-bump.js: when a pull request's checks may be skipped
 */

import { describe, expect, it } from 'vitest';
import { hasPassed, isVersionBump } from '../../../scripts/lib/version-bump.js';

const manifest = (values: object) =>
    JSON.stringify({ name: 'sftools', permissions: [], ...values });
const OLD = manifest({ version: '2.6.0' });
const NEW = manifest({ version: '2.6.1' });

describe('isVersionBump', () => {
    it('is true when only the version changed', () => {
        expect(isVersionBump(['manifest.json'], OLD, NEW)).toBe(true);
    });

    it.each([
        ['another file changed too', ['manifest.json', 'src/a.ts'], OLD, NEW],
        ['only another file changed', ['src/a.ts'], OLD, OLD],
        ['only another manifest.json changed', ['vscode/manifest.json'], OLD, NEW],
        ['nothing changed', [], OLD, OLD],
        [
            'a permission was added with the version',
            ['manifest.json'],
            OLD,
            manifest({ version: '2.6.1', permissions: ['tabs'] }),
        ],
        [
            'another manifest value changed and the version did not',
            ['manifest.json'],
            OLD,
            manifest({ version: '2.6.0', name: 'other' }),
        ],
    ])('is false when %s', (_case, files, before, after) => {
        expect(isVersionBump(files, before, after)).toBe(false);
    });
});

describe('hasPassed', () => {
    const checkRun = (conclusion: string | null, started_at: string) => ({
        status: conclusion ? 'completed' : 'in_progress',
        conclusion,
        started_at,
    });

    it('is true when the newest run passed', () => {
        const runs = [checkRun('failure', '2026-01-01'), checkRun('success', '2026-01-02')];
        expect(hasPassed(runs)).toBe(true);
    });

    it.each([
        ['there is no run', []],
        ['the run is not finished', [checkRun(null, '2026-01-01')]],
        ['the run was skipped, as on a draft', [checkRun('skipped', '2026-01-01')]],
        ['the run was cancelled', [checkRun('cancelled', '2026-01-01')]],
        [
            'a newer run failed',
            [checkRun('success', '2026-01-01'), checkRun('failure', '2026-01-02')],
        ],
    ])('is false when %s', (_case, runs) => {
        expect(hasPassed(runs)).toBe(false);
    });
});
