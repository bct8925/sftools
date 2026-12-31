import { useCallback, useEffect, useRef } from 'react';
import { icons } from '../../lib/icons';
import type { QueryTabState } from './useQueryState';
import styles from './QueryTab.module.css';

interface QueryTabsProps {
    tabs: QueryTabState[];
    activeTabId: string | null;
    onTabSelect: (tabId: string) => void;
    onTabRefresh: (tabId: string) => void;
    onTabClose: (tabId: string) => void;
}

export function QueryTabs({
    tabs,
    activeTabId,
    onTabSelect,
    onTabRefresh,
    onTabClose,
}: QueryTabsProps) {
    const tabRefs = useRef<Map<string, HTMLDivElement>>(new Map());

    const setTabRef = useCallback((tabId: string, el: HTMLDivElement | null) => {
        if (el) tabRefs.current.set(tabId, el);
        else tabRefs.current.delete(tabId);
    }, []);

    useEffect(() => {
        if (!activeTabId) return;
        const el = tabRefs.current.get(activeTabId);
        el?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
    }, [activeTabId]);

    const getTabLabel = useCallback((tab: QueryTabState): string => {
        if (tab.objectName) {
            return tab.objectName;
        }
        const maxLength = 30;
        if (tab.query.length <= maxLength) return tab.query;
        return `${tab.query.substring(0, maxLength)}...`;
    }, []);

    const handleTabClick = useCallback(
        (tabId: string) => {
            onTabSelect(tabId);
        },
        [onTabSelect]
    );

    const handleRefreshClick = useCallback(
        (e: React.MouseEvent, tabId: string) => {
            e.stopPropagation();
            onTabRefresh(tabId);
        },
        [onTabRefresh]
    );

    const handleCloseClick = useCallback(
        (e: React.MouseEvent, tabId: string) => {
            e.stopPropagation();
            onTabClose(tabId);
        },
        [onTabClose]
    );

    if (tabs.length === 0) {
        return (
            <div className={styles.tabs} data-testid="query-tabs">
                <div className={styles.tabsEmpty}>Run a query to see results</div>
            </div>
        );
    }

    return (
        <div className={styles.tabs} data-testid="query-tabs">
            {tabs.map(tab => (
                <div
                    key={tab.id}
                    ref={el => setTabRef(tab.id, el)}
                    className={`${styles.tab}${tab.id === activeTabId ? ` ${styles.tabActive}` : ''}`}
                    onClick={() => handleTabClick(tab.id)}
                    data-testid="query-tab"
                    data-active={tab.id === activeTabId ? 'true' : 'false'}
                >
                    <span
                        className={styles.tabLabel}
                        title={tab.query}
                        data-testid="query-tab-label"
                    >
                        {getTabLabel(tab)}
                    </span>
                    <button
                        className={styles.tabRefresh}
                        title="Refresh"
                        onClick={e => handleRefreshClick(e, tab.id)}
                        dangerouslySetInnerHTML={{ __html: icons.refreshTab }}
                        data-testid="query-tab-refresh"
                    />
                    <button
                        className={styles.tabClose}
                        title="Close"
                        onClick={e => handleCloseClick(e, tab.id)}
                        dangerouslySetInnerHTML={{ __html: icons.closeTab }}
                        data-testid="query-tab-close"
                    />
                </div>
            ))}
        </div>
    );
}
