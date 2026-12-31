import styles from './UtilsTab.module.css';
import { FlowCleanup } from '../utils-tools/FlowCleanup';

export function UtilsTab() {
    return (
        <div className={styles.utilsContent} data-testid="utils-tab">
            <FlowCleanup />
        </div>
    );
}
