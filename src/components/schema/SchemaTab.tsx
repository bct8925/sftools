import { useConnection } from '../../contexts/ConnectionContext';
import { SchemaPage } from './SchemaPage';

export function SchemaTab() {
    const { activeConnection, isAuthenticated } = useConnection();

    if (!isAuthenticated || !activeConnection) return null;

    return (
        <SchemaPage connectionId={activeConnection.id} instanceUrl={activeConnection.instanceUrl} />
    );
}
