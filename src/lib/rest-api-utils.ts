export function shouldShowBody(method: string): boolean {
    return method === 'POST' || method === 'PATCH' || method === 'PUT';
}
