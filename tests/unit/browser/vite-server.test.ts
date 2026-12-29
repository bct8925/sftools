// @vitest-environment node
import { AddressInfo, createServer, Server } from 'net';
import { afterEach, describe, expect, it } from 'vitest';
import { startViteServer, ViteServer } from '../../browser/helpers/vite-server';

describe('startViteServer', () => {
    let otherServer: Server | null = null;
    let viteServer: ViteServer | null = null;

    // Stands in for another run's Vite server; returns the port it holds
    async function occupyPort(): Promise<number> {
        const server = createServer();
        otherServer = server;
        await new Promise<void>(resolve => server.listen(0, 'localhost', resolve));

        return (server.address() as AddressInfo).port;
    }

    async function releasePort(): Promise<void> {
        await new Promise(resolve => otherServer?.close(resolve));
        otherServer = null;
    }

    afterEach(async () => {
        await viteServer?.close();
        viteServer = null;
        if (otherServer) await releasePort();
    });

    it('VS-U-001: uses the preferred port when it is free', async () => {
        // Setup
        const port = await occupyPort();
        await releasePort();

        // Test
        viteServer = await startViteServer(port);

        // Asserts
        expect(viteServer.baseUrl).toBe(`http://localhost:${port}`);
    });

    it('VS-U-002: reports the port it really got when the preferred port is taken', async () => {
        // Setup
        const takenPort = await occupyPort();

        // Test
        viteServer = await startViteServer(takenPort);

        // Asserts
        expect(viteServer.baseUrl).not.toBe(`http://localhost:${takenPort}`);
        const response = await fetch(`${viteServer.baseUrl}/pages/app/app.html`);
        expect(await response.text()).toContain('/@vite/client');
    });

    it('VS-U-003: stops serving after close', async () => {
        // Setup
        const { baseUrl, close } = await startViteServer(await occupyPort());

        // Test
        await close();

        // Asserts
        await expect(fetch(baseUrl)).rejects.toThrow();
    });
});
