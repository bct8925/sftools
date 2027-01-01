// Global test setup for Vitest
// Installs Chrome mock and resets state between tests

import { chromeMock } from './mocks/chrome.js';
import { createLocksMock } from './mocks/locks.js';

// Install Chrome mock globally before all tests
globalThis.chrome = chromeMock as typeof chrome;

if (typeof navigator !== 'undefined' && !navigator.locks) {
    Object.defineProperty(navigator, 'locks', { value: createLocksMock() });
}

// Also mock crypto.randomUUID for connection ID generation
if (!globalThis.crypto) {
    globalThis.crypto = {} as Crypto;
}
if (!globalThis.crypto.randomUUID) {
    let counter = 0;
    globalThis.crypto.randomUUID = (): `${string}-${string}-${string}-${string}-${string}` =>
        `test-uuid-${++counter}` as `${string}-${string}-${string}-${string}-${string}`;
}

// Reset all mocks between tests
beforeEach(() => {
    chromeMock._reset();
    // Reset UUID counter for predictable IDs
    let counter = 0;
    globalThis.crypto.randomUUID = (): `${string}-${string}-${string}-${string}-${string}` =>
        `test-uuid-${++counter}` as `${string}-${string}-${string}-${string}-${string}`;
});
