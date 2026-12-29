import { createServer } from 'vite';

export interface ViteServer {
    /** Origin the server really listens on, e.g. `http://localhost:5174` */
    baseUrl: string;
    close: () => Promise<void>;
}

/**
 * Start the Vite dev server for browser automation.
 *
 * Vite moves to the next free port when `preferredPort` is taken (another run on the same
 * machine), so callers must load pages from `baseUrl` and never build a URL from the port.
 *
 * Runs in this process instead of spawning the Vite CLI: a server that dies with its owner
 * can't be left behind holding a port.
 */
export async function startViteServer(preferredPort: number): Promise<ViteServer> {
    const server = await createServer({
        logLevel: 'warn',
        server: { port: preferredPort },
    });

    try {
        await server.listen();

        const localUrl = server.resolvedUrls?.local[0];
        if (!localUrl) {
            throw new Error('Vite dev server started without a local URL');
        }

        return { baseUrl: new URL(localUrl).origin, close: () => server.close() };
    } catch (err) {
        await server.close();
        throw err;
    }
}
