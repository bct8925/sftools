// Proxy status, as the service worker tells every open page

export interface ProxyStatusMessage {
    type: 'proxyStatus';
    connected: boolean;
    httpPort: number | null;
    version: string | null;
}
