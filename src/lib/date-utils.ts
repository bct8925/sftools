export function getFutureDate(minutes: number): Date {
    return new Date(Date.now() + minutes * 60 * 1000);
}

export function getISODateFromNow(minutes: number): string {
    return getFutureDate(minutes).toISOString();
}

export function getNowISO(): string {
    return new Date().toISOString();
}

/**
 * @param timestamp - The timestamp to check (milliseconds since epoch)
 */
export function isExpired(timestamp: number, minutes: number): boolean {
    const expirationMs = minutes * 60 * 1000;
    return Date.now() - timestamp > expirationMs;
}

/**
 * @param timestamp - Timestamp in milliseconds
 */
export function formatRelativeTime(timestamp: number): string {
    const now = Date.now();
    const diff = now - timestamp;
    const minutes = Math.floor(diff / 60000);
    const hours = Math.floor(diff / 3600000);
    const days = Math.floor(diff / 86400000);

    if (minutes < 1) return 'Just now';
    if (minutes < 60) return `${minutes}m ago`;
    if (hours < 24) return `${hours}h ago`;
    if (days < 7) return `${days}d ago`;
    return new Date(timestamp).toLocaleDateString();
}

/**
 * Format: "YYYYMMDDTHHMMSS" (e.g., "20240115T143022")
 */
export function getFilenameTimestamp(): string {
    return new Date().toISOString().slice(0, 19).replace(/[:-]/g, '');
}
