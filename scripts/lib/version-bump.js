/** Decides whether a push only raised the version, so its checks don't need to run again. */

const MANIFEST = 'manifest.json';

/**
 * @param {string[]} changedFiles paths that differ between the two commits
 * @param {string} manifestBefore text of manifest.json in the older commit
 * @param {string} manifestAfter text of manifest.json in the newer commit
 */
export function isVersionBump(changedFiles, manifestBefore, manifestAfter) {
    if (changedFiles.length !== 1 || changedFiles[0] !== MANIFEST) return false;

    const { version: versionBefore, ...before } = JSON.parse(manifestBefore);
    const { version: versionAfter, ...after } = JSON.parse(manifestAfter);
    return versionBefore !== versionAfter && JSON.stringify(before) === JSON.stringify(after);
}

/**
 * A commit can have several runs of one check, for example after a rerun. The newest one counts.
 * @param {{ status: string, conclusion: string | null, started_at: string }[]} checkRuns
 */
export function hasPassed(checkRuns) {
    const [newest] = [...checkRuns].sort((a, b) => b.started_at.localeCompare(a.started_at));
    return newest?.status === 'completed' && newest.conclusion === 'success';
}
