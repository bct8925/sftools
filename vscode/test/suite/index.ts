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
    for (const file of fs.readdirSync(__dirname).sort()) {
        if (file.endsWith('.test.js')) mocha.addFile(path.join(__dirname, file));
    }
    return new Promise((resolve, reject) => {
        mocha.run(failures =>
            failures > 0 ? reject(new Error(`${failures} test(s) failed`)) : resolve()
        );
    });
}
