// Mocha entry point, loaded by VS Code inside the extension host.
import * as path from 'path';
import * as fs from 'fs';
import Mocha from 'mocha';

export function run(): Promise<void> {
    const mocha = new Mocha({
        ui: 'bdd',
        color: true,
        timeout: 30000,
        grep: process.env.VSCODE_TEST_GREP || undefined,
    });
    // Live mode (SFTOOLS_LIVE=1) runs only live.test.js; the default run never touches a real org
    const live = process.env.SFTOOLS_LIVE === '1';
    for (const file of fs.readdirSync(__dirname).sort()) {
        if (!file.endsWith('.test.js')) continue;
        if ((file === 'live.test.js') === live) mocha.addFile(path.join(__dirname, file));
    }
    return new Promise((resolve, reject) => {
        mocha.run(failures =>
            failures > 0 ? reject(new Error(`${failures} test(s) failed`)) : resolve()
        );
    });
}
