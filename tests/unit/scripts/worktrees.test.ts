import { describe, expect, it } from 'vitest';
import { getFilesToKeep, getKeepReason, parseWorktrees } from '../../../scripts/lib/worktrees.js';

const FINISHED = {
    isMain: false,
    isLocked: false,
    isCurrent: false,
    filesToKeep: [],
    isOnMain: false,
    isInMergedPr: true,
};

describe('parseWorktrees', () => {
    it('reads branches, detached heads and locks', () => {
        // Setup
        const porcelain = [
            'worktree /repo\nHEAD aaa\nbranch refs/heads/main',
            'worktree /repo/wt/one two\nHEAD bbb\nbranch refs/heads/fix/thing\nlocked in use',
            'worktree /repo/wt/three\nHEAD ccc\ndetached\n',
        ].join('\n\n');

        // Test
        const worktrees = parseWorktrees(porcelain);

        // Asserts
        expect(worktrees).toEqual([
            { path: '/repo', head: 'aaa', branch: 'main', isMain: true, isLocked: false },
            {
                path: '/repo/wt/one two',
                head: 'bbb',
                branch: 'fix/thing',
                isMain: false,
                isLocked: true,
            },
            { path: '/repo/wt/three', head: 'ccc', branch: null, isMain: false, isLocked: false },
        ]);
    });
});

describe('getFilesToKeep', () => {
    it('skips build output but keeps edits, new files and other ignored files', () => {
        // Setup
        const status =
            '!! dist/\n!! vscode/node_modules/\n!! .env.test\n M src/a.ts\n?? notes.md\n';

        // Test
        const files = getFilesToKeep(status);

        // Asserts
        expect(files).toEqual(['.env.test', 'src/a.ts', 'notes.md']);
    });

    it('keeps an untracked folder that is only named like build output', () => {
        // Test
        const files = getFilesToKeep('?? out/\n');

        // Asserts
        expect(files).toEqual(['out/']);
    });
});

describe('getKeepReason', () => {
    it('lets a clean worktree with merged work go', () => {
        // Test and asserts
        expect(getKeepReason(FINISHED)).toBeNull();
    });

    it.each([
        [{ isMain: true }, 'main checkout'],
        [{ isCurrent: true }, 'you are in it'],
        [{ isLocked: true }, 'locked'],
        [{ filesToKeep: ['.env.test'] }, 'has files to keep: .env.test'],
        [{ isOnMain: true }, 'no commits of its own, may be new'],
        [{ isInMergedPr: false }, 'has commits that no merged PR contains'],
    ])('keeps a worktree when %o', (change, reason) => {
        // Test and asserts
        expect(getKeepReason({ ...FINISHED, ...change })).toBe(reason);
    });
});
