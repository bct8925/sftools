import { useRef, useCallback, useEffect, forwardRef, useImperativeHandle } from 'react';
import { CodeEditor, type CodeEditorRef } from '../code-editor/CodeEditor';
import {
    soqlCompletionSource,
    activateSOQLAutocomplete,
    deactivateSOQLAutocomplete,
    clearState as clearAutocompleteState,
} from '../../api/soql-autocomplete';

export interface QueryEditorRef {
    getValue: () => string;
    setValue: (value: string) => void;
    focus: () => void;
}

interface QueryEditorProps {
    /** Initial value for the editor */
    value?: string;
    onChange?: (value: string) => void;
    /** Called on Ctrl/Cmd+Enter */
    onExecute?: () => void;
    lineNumbers?: 'on' | 'off';
    wordWrap?: 'on' | 'off';
    autocomplete?: 'on' | 'off';
    className?: string;
}

export const QueryEditor = forwardRef<QueryEditorRef, QueryEditorProps>(
    (
        { value, onChange, onExecute, lineNumbers, wordWrap, autocomplete = 'on', className },
        ref
    ) => {
        const editorRef = useRef<CodeEditorRef>(null);

        useEffect(() => {
            if (autocomplete === 'on') {
                activateSOQLAutocomplete();
            } else {
                deactivateSOQLAutocomplete();
            }
        }, [autocomplete]);

        useImperativeHandle(ref, () => ({
            getValue: () => editorRef.current?.getValue() ?? '',
            setValue: (val: string) => editorRef.current?.setValue(val),
            focus: () => editorRef.current?.focus(),
        }));

        const handleChange = useCallback(
            (val: string) => {
                onChange?.(val);
            },
            [onChange]
        );

        const handleExecute = useCallback(() => {
            onExecute?.();
        }, [onExecute]);

        return (
            <CodeEditor
                ref={editorRef}
                language="sql"
                completionSource={soqlCompletionSource}
                value={value}
                onChange={handleChange}
                onExecute={handleExecute}
                lineNumbers={lineNumbers}
                wordWrap={wordWrap}
                className={className}
                resizable={true}
                data-testid="query-editor"
            />
        );
    }
);

QueryEditor.displayName = 'QueryEditor';

export function clearQueryAutocompleteState(): void {
    clearAutocompleteState();
}
