/**
 * Extension Test Global Setup
 *
 * The suite loads the unpacked extension from the project root, whose manifest.json
 * points into dist/. Fail fast with a clear message when there is no build.
 */

import { existsSync } from 'fs';
import path from 'path';

export function setup(): void {
    const required = [
        'dist/background.js',
        'dist/pages/app/app.html',
        'dist/pages/record/record.html',
    ];
    const missing = required.filter(file => !existsSync(path.resolve(process.cwd(), file)));
    if (missing.length > 0) {
        throw new Error(
            `Extension build not found (${missing.join(', ')}). Run \`npm run build\` first, ` +
                'or use `npm run test:extension`, which builds before testing.'
        );
    }
}
