/// <reference types="vite/client" />

declare module '*.svg?raw' {
    const content: string;
    export default content;
}

declare module '*?url' {
    const url: string;
    export default url;
}

// CSS imports (side-effect only in this project)
declare module '*.css';

declare const __SFTOOLS_DEBUG__: boolean;
