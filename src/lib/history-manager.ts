// History & Favorites Manager for component tabs
import { storage, type StorageItems } from '../platform';
// Handles storage and data management for history/favorites lists

export interface HistoryEntry<_T extends string = 'content'> {
    id: string;
    timestamp: number;
    [key: string]: unknown;
}

export interface FavoriteEntry<_T extends string = 'content'> extends HistoryEntry<_T> {
    label: string;
}

export interface HistoryManagerOptions {
    maxSize?: number;
    contentProperty?: string;
}

export interface StorageKeys {
    history: string;
    favorites: string;
}

/** Where a tool keeps its history and favorites, and the property that holds an item's content */
export interface HistorySource {
    storageKeys: StorageKeys;
    contentProperty: string;
}

export const QUERY_HISTORY: HistorySource = {
    storageKeys: { history: 'queryHistory', favorites: 'queryFavorites' },
    contentProperty: 'query',
};
export const APEX_HISTORY: HistorySource = {
    storageKeys: { history: 'apexHistory', favorites: 'apexFavorites' },
    contentProperty: 'code',
};
export const REST_API_HISTORY: HistorySource = {
    storageKeys: { history: 'restApiHistory', favorites: 'restApiFavorites' },
    contentProperty: 'request',
};

interface SavedLists {
    history: HistoryEntry[];
    favorites: FavoriteEntry[];
}

function getLists(data: StorageItems, storageKeys: StorageKeys): SavedLists {
    return {
        history: (data[storageKeys.history] as HistoryEntry[]) || [],
        favorites: (data[storageKeys.favorites] as FavoriteEntry[]) || [],
    };
}

/**
 * Get the content of the item used last, from history or favorites.
 * History is stored newest first. Favorites aren't: using one only updates its timestamp.
 */
export async function getMostRecentContent({
    storageKeys,
    contentProperty,
}: HistorySource): Promise<string | undefined> {
    const data = await storage.get([storageKeys.history, storageKeys.favorites]);
    const { history, favorites } = getLists(data, storageKeys);

    // On a tie the favorite wins
    const mostRecent = [...favorites, ...history.slice(0, 1)].reduce<HistoryEntry | undefined>(
        (latest, item) => (!latest || item.timestamp > latest.timestamp ? item : latest),
        undefined
    );
    return mostRecent?.[contentProperty] as string | undefined;
}

export class HistoryManager {
    private storageKeys: StorageKeys;
    private maxSize: number;
    private contentProperty: string;

    public history: HistoryEntry[] = [];
    public favorites: FavoriteEntry[] = [];

    constructor(storageKeys: StorageKeys, options: HistoryManagerOptions = {}) {
        this.storageKeys = storageKeys;
        this.maxSize = options.maxSize || 30;
        this.contentProperty = options.contentProperty || 'content';
    }

    /**
     * Load history and favorites from storage
     */
    async load(): Promise<void> {
        const { history, favorites } = this.storageKeys;
        this.setLists(await storage.get([history, favorites]));
    }

    /**
     * Save item to history
     * If item is already in favorites, just update timestamp
     * If item exists in history, move it to the top
     */
    async saveToHistory(content: string, metadata?: Record<string, unknown>): Promise<void> {
        const trimmed = content.trim();
        if (!trimmed) return;

        const isSameContent = (item: HistoryEntry) =>
            (item[this.contentProperty] as string).trim() === trimmed;

        await this.changeLists(({ history, favorites }) => {
            // If already in favorites, just update the timestamp
            const favorite = favorites.find(isSameContent);
            if (favorite) {
                const used = { ...favorite, timestamp: Date.now() };
                return { favorites: favorites.map(item => (item === favorite ? used : item)) };
            }

            const entry = this.buildEntry(trimmed, metadata);
            const others = history.filter(item => !isSameContent(item));
            return { history: [entry, ...others].slice(0, this.maxSize) };
        });
    }

    /**
     * Add item to favorites with a label
     */
    async addToFavorites(
        content: string,
        label: string,
        metadata?: Record<string, unknown>
    ): Promise<void> {
        const trimmedContent = content.trim();
        const trimmedLabel = label.trim();

        if (!trimmedContent || !trimmedLabel) return;

        await this.changeLists(({ favorites }) => {
            const entry = { ...this.buildEntry(trimmedContent, metadata), label: trimmedLabel };
            return { favorites: [entry, ...favorites] };
        });
    }

    /**
     * Remove item from history by ID
     */
    async removeFromHistory(id: string): Promise<void> {
        await this.changeLists(({ history }) => ({
            history: history.filter(item => item.id !== id),
        }));
    }

    /**
     * Remove item from favorites by ID
     */
    async removeFromFavorites(id: string): Promise<void> {
        await this.changeLists(({ favorites }) => ({
            favorites: favorites.filter(item => item.id !== id),
        }));
    }

    /**
     * Get a preview of content (truncated)
     */
    getPreview(content: string, maxLength: number = 60): string {
        const cleaned = content.replace(/\s+/g, ' ').trim();
        return cleaned.length > maxLength ? `${cleaned.substring(0, maxLength)}...` : cleaned;
    }

    /**
     * Format timestamp as relative time
     */
    formatRelativeTime(timestamp: number): string {
        const now = Date.now();
        const elapsedMs = now - timestamp;
        const minutes = Math.floor(elapsedMs / 60000);
        const hours = Math.floor(elapsedMs / 3600000);
        const days = Math.floor(elapsedMs / 86400000);

        if (minutes < 1) return 'Just now';
        if (minutes < 60) return `${minutes}m ago`;
        if (hours < 24) return `${hours}h ago`;
        if (days < 7) return `${days}d ago`;
        return new Date(timestamp).toLocaleDateString();
    }

    /**
     * Change the lists as they are stored now, not as this window last saw them:
     * another window may have saved since.
     */
    private async changeLists(change: (saved: SavedLists) => Partial<SavedLists>): Promise<void> {
        const { history: historyKey, favorites: favoritesKey } = this.storageKeys;
        const data = await storage.change([historyKey, favoritesKey], saved => {
            const { history, favorites } = change(getLists(saved, this.storageKeys));
            return {
                ...(history && { [historyKey]: history }),
                ...(favorites && { [favoritesKey]: favorites }),
            };
        });
        this.setLists(data);
    }

    private setLists(data: StorageItems): void {
        const { history, favorites } = getLists(data, this.storageKeys);
        this.history = history;
        this.favorites = favorites;
    }

    private buildEntry(content: string, metadata?: Record<string, unknown>): HistoryEntry {
        return {
            // Not the time: two windows can save in the same millisecond
            id: crypto.randomUUID(),
            [this.contentProperty]: content,
            timestamp: Date.now(),
            ...metadata,
        };
    }
}
