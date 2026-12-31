import type { FetchResponse } from './fetch';

export function isCorsError(response: FetchResponse): boolean {
    // LADR: The proxy bypasses CORS, and the popup would hide the warning to check before retrying
    if (response.maybeSent) return false;

    // CORS errors typically manifest as:
    // 1. Failed requests with status 0 (network error)
    // 2. "Failed to fetch" error message (generic browser CORS/network error)
    // 3. Error message containing CORS-related keywords (rare, but check anyway)
    const errorText = (response.error || '').toLowerCase();
    if (!response.success && response.status === 0 && errorText.includes('failed to fetch')) {
        return true;
    }

    const corsKeywords = ['cors', 'cross-origin', 'access-control'];
    return corsKeywords.some(keyword => errorText.includes(keyword));
}

export function showCorsErrorModal(): void {
    const event = new CustomEvent('show-cors-error');
    document.dispatchEvent(event);
}
