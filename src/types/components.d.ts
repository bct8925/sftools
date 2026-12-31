import type { SalesforceConnection } from './salesforce';

export interface ConnectionChangedEvent extends CustomEvent<SalesforceConnection | null> {
    type: 'connection-changed';
}

export interface ThemeChangedEvent extends CustomEvent<'light' | 'dark'> {
    type: 'theme-changed';
}

declare global {
    interface DocumentEventMap {
        'connection-changed': ConnectionChangedEvent;
        'theme-changed': ThemeChangedEvent;
    }

    interface WindowEventMap {
        'connection-changed': ConnectionChangedEvent;
        'theme-changed': ThemeChangedEvent;
    }
}

export {};
