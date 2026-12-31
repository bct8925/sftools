#!/usr/bin/env node

/**
 * Tells a pull request workflow whether it can skip its work: the push only changed the version in
 * manifest.json, and the same check passed on the commit before it.
 *
 * Any doubt or error means "don't skip", so a mistake here costs time and never hides a failure.
 *
 * Usage: node scripts/check-version-bump.js <check name>
 * Reads BEFORE_SHA (empty unless the event is a push to an open PR), HEAD_SHA, GITHUB_REPOSITORY
 * and GH_TOKEN. Writes `skip=true|false` to GITHUB_OUTPUT.
 */

import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { hasPassed, isVersionBump } from './lib/version-bump.js';

const { BEFORE_SHA, HEAD_SHA, GITHUB_REPOSITORY, GITHUB_OUTPUT } = process.env;

function run(command, ...args) {
    return execFileSync(command, args, { encoding: 'utf-8' });
}

function canSkip(checkName) {
    if (!BEFORE_SHA || !HEAD_SHA) return false;

    // Compare the two commits themselves, which also holds after a rebase or a force push
    run('git', 'fetch', '--quiet', '--depth=1', 'origin', BEFORE_SHA, HEAD_SHA);
    const changedFiles = run('git', 'diff', '--name-only', BEFORE_SHA, HEAD_SHA)
        .split('\n')
        .filter(Boolean);
    const manifests = [BEFORE_SHA, HEAD_SHA].map(sha => run('git', 'show', `${sha}:manifest.json`));
    if (!isVersionBump(changedFiles, ...manifests)) return false;

    const { check_runs: checkRuns } = JSON.parse(
        run(
            'gh',
            'api',
            `repos/${GITHUB_REPOSITORY}/commits/${BEFORE_SHA}/check-runs?check_name=${checkName}&filter=all`
        )
    );
    return hasPassed(checkRuns);
}

let skip = false;
try {
    skip = canSkip(process.argv[2]);
} catch (error) {
    console.warn(`Could not compare with the last push: ${error.message}`);
}

console.log(
    skip
        ? `Only the version changed, and ${process.argv[2]} passed on ${BEFORE_SHA}. Skipping.`
        : 'Running everything.'
);
if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, `skip=${skip}\n`);
