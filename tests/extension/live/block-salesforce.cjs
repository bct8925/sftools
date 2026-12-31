/**
 * Preloaded into the real proxy by the "blocked" native host. Salesforce names resolve to this
 * computer, where nothing listens on port 443, so every connection is refused before anything
 * is sent, as a firewall would do. Each blocked lookup is written to SFTOOLS_BLOCKED_LOG.
 */

const dns = require('node:dns');
const { appendFileSync } = require('node:fs');

const LOCAL = { address: '127.0.0.1', family: 4 };
const lookup = dns.lookup;

dns.lookup = (hostname, options, callback) => {
    if (!/\.(salesforce|force)\.com$/.test(hostname)) return lookup(hostname, options, callback);

    appendFileSync(process.env.SFTOOLS_BLOCKED_LOG, `${hostname}\n`);
    const done = callback ?? options;
    if (options.all) {
        process.nextTick(done, null, [LOCAL]);
    } else {
        process.nextTick(done, null, LOCAL.address, LOCAL.family);
    }
};
