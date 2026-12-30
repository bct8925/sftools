// Lets the parts of the app that switch Connection ask which Tools hold unsaved changes
import { useEffect } from 'react';

const reports = new Set<{ tool: string }>();

/**
 * Report that a Tool holds changes that leaving the Active Connection would block
 * @param tool - Tool name to show the user
 */
export function useUnsavedChanges(tool: string, hasUnsavedChanges: boolean): void {
    useEffect(() => {
        if (!hasUnsavedChanges) return;

        const report = { tool };
        reports.add(report);
        return () => {
            reports.delete(report);
        };
    }, [tool, hasUnsavedChanges]);
}

export function getToolsWithUnsavedChanges(): string[] {
    return [...reports].map(report => report.tool);
}
