/**
 * Decide which git worktrees are finished and safe to remove.
 *
 * Used by scripts/clean-worktrees.js. Anything unclear is kept.
 */

import path from 'node:path';

// Ignored by git and rebuilt by npm or the test suites. Any other ignored file, such as .env.test,
// exists only in that worktree, so it counts as something to keep.
const REBUILDABLE = new Set([
    'node_modules',
    'dist',
    'out',
    'coverage',
    'test-results',
    '.vscode-test',
    '.DS_Store',
]);

/** Parse `git worktree list --porcelain`. The first entry is always the main checkout. */
export function parseWorktrees(porcelain) {
    return porcelain
        .trim()
        .split('\n\n')
        .map((entry, index) => {
            const fields = new Map(
                entry.split('\n').map(line => {
                    const [key, ...value] = line.split(' ');
                    return [key, value.join(' ')];
                })
            );
            return {
                path: fields.get('worktree'),
                head: fields.get('HEAD'),
                branch: fields.get('branch')?.replace('refs/heads/', '') ?? null,
                isMain: index === 0,
                isLocked: fields.has('locked'),
            };
        });
}

/** Files that removing the worktree would lose, from `git status --porcelain --ignored`. */
export function getFilesToKeep(status) {
    return status
        .split('\n')
        .filter(Boolean)
        .filter(line => !(line.startsWith('!! ') && REBUILDABLE.has(path.basename(line.slice(3)))))
        .map(line => line.slice(3));
}

/** Why a worktree must stay, or null when it is safe to remove. */
export function getKeepReason({
    isMain,
    isLocked,
    isCurrent,
    filesToKeep,
    isOnMain,
    isInMergedPr,
}) {
    if (isMain) {
        return 'main checkout';
    }

    if (isCurrent) {
        return 'you are in it';
    }

    if (isLocked) {
        return 'locked';
    }

    if (filesToKeep.length) {
        return `has files to keep: ${filesToKeep.slice(0, 3).join(', ')}`;
    }

    // PRs are squashed, so a finished branch is never on main itself. A worktree whose commit is on
    // main has no work of its own, and may be one that a session just started.
    if (isOnMain) {
        return 'no commits of its own, may be new';
    }

    if (!isInMergedPr) {
        return 'has commits that no merged PR contains';
    }

    return null;
}
