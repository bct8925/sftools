// Shared contract for the code editor used by the tool tabs.
// Both builds render it with Monaco (../monaco-editor/MonacoEditor.tsx). In the VS Code
// build, ../monaco-editor/editor-host.vscode.ts takes its theme, syntax highlighting
// and completions from VS Code.

import type { CompletionSource } from '../../lib/completion';

export type CodeEditorLanguage = 'sql' | 'apex' | 'json' | 'xml' | 'javascript' | 'text';

export interface CodeEditorMarker {
    message: string;
    /** 1-based line number */
    line: number;
    /** 1-based start column (defaults to 1) */
    startColumn?: number;
    /** 1-based end column (defaults to the end of the line) */
    endColumn?: number;
    severity?: 'error' | 'warning' | 'info';
}

export interface CodeEditorRef {
    getValue: () => string;
    setValue: (value: string) => void;
    appendValue: (text: string) => void;
    clear: () => void;
    setMarkers: (markers: CodeEditorMarker[]) => void;
    clearMarkers: () => void;
    focus: () => void;
}

export interface CodeEditorProps {
    language?: CodeEditorLanguage;
    /** Initial value */
    value?: string;
    onChange?: (value: string) => void;
    /** Called on Ctrl/Cmd+Enter */
    onExecute?: () => void;
    readonly?: boolean;
    resizable?: boolean;
    lineNumbers?: 'on' | 'off';
    wordWrap?: 'on' | 'off';
    className?: string;
    'data-testid'?: string;
    /** Completion suggestions for this editor only */
    completionSource?: CompletionSource;
}
