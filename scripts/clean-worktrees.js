#!/usr/bin/env node

/**
 * List the git worktrees whose work is merged, and remove them when asked.
 *
 * Usage: npm run clean:worktrees               List only
 *    or: npm run clean:worktrees -- --remove   Remove the ones marked "remove"
 *
 * Needs the GitHub CLI (gh), because squashed PRs can't be recognized from git alone. Never uses
 * --force, and leaves branches in place.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import { getFilesToKeep, getKeepReason, parseWorktrees } from './lib/worktrees.js';

const shouldRemove = process.argv.includes('--remove');

function run(command, args) {
    return execFileSync(command, args, { encoding: 'utf-8' });
}

/** False also when git doesn't have one of the commits, so an unknown worktree is kept. */
function isAncestor(commit, of) {
    return (
        spawnSync('git', ['merge-base', '--is-ancestor', commit, of], { stdio: 'ignore' })
            .status === 0
    );
}

function getMergedPrHeads() {
    const args = ['pr', 'list', '--state', 'merged', '--limit', '200', '--json', 'headRefOid'];
    return JSON.parse(run('gh', args)).map(pr => pr.headRefOid);
}

function inspect(worktree, mergedPrHeads) {
    const status = run('git', ['-C', worktree.path, 'status', '--porcelain', '--ignored']);
    return getKeepReason({
        ...worktree,
        isCurrent: !path.relative(worktree.path, process.cwd()).startsWith('..'),
        filesToKeep: getFilesToKeep(status),
        isOnMain: isAncestor(worktree.head, 'origin/main'),
        isInMergedPr: mergedPrHeads.some(
            head => head === worktree.head || isAncestor(worktree.head, head)
        ),
    });
}

try {
    run('git', ['fetch', '--quiet', 'origin', 'main']);
    const mergedPrHeads = getMergedPrHeads();
    const worktrees = parseWorktrees(run('git', ['worktree', 'list', '--porcelain']));

    const toRemove = [];
    for (const worktree of worktrees.filter(({ isMain }) => !isMain)) {
        const keepReason = inspect(worktree, mergedPrHeads);
        console.log(
            `${keepReason ? 'keep  ' : 'remove'}  ${path.basename(worktree.path)}${keepReason ? `  (${keepReason})` : ''}`
        );
        if (!keepReason) {
            toRemove.push(worktree);
        }
    }

    if (!shouldRemove) {
        console.log(
            `\n${toRemove.length} can go. To remove them: npm run clean:worktrees -- --remove`
        );
    } else {
        for (const { path: worktreePath } of toRemove) {
            run('git', ['worktree', 'remove', worktreePath]);
        }
        console.log(`\nRemoved ${toRemove.length}.`);
    }
} catch (error) {
    console.error('❌ Error:', error.message);
    process.exit(1);
}
