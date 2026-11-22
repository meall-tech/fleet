// Adapted from the8020/uui services/shell/frontend/components/code-editor/library.ts
// at b14a6096fee6bd4f64c6b25c16064822cefb225a. Tuxee resolves npm packages
// locally so the application build has no CDN or runtime package imports.
export type { Extension } from '@codemirror/state';
export type { Diagnostic } from '@codemirror/lint';
export {
    Compartment,
    EditorState,
    StateEffect,
    StateField,
    Transaction,
} from '@codemirror/state';
export {
    Decoration,
    drawSelection,
    EditorView,
    gutter,
    GutterMarker,
    keymap,
    lineNumbers,
    ViewPlugin,
    WidgetType,
} from '@codemirror/view';
export {
    bracketMatching,
    ensureSyntaxTree,
    HighlightStyle,
    indentOnInput,
    StreamLanguage,
    syntaxHighlighting,
    syntaxTree,
} from '@codemirror/language';
export { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
export { linter, lintGutter } from '@codemirror/lint';
export { tags } from '@lezer/highlight';
export {
    SearchQuery,
    setSearchQuery,
    getSearchQuery,
    openSearchPanel,
    closeSearchPanel,
    findNext,
    findPrevious,
    replaceNext,
    replaceAll,
} from '@codemirror/search';
import { search as codeMirrorSearch } from '@codemirror/search';
export const search = (config: Parameters<typeof codeMirrorSearch>[0] & { lineOffset?: number }) => codeMirrorSearch(config);

export const languages = {
    javascript: () => import('@codemirror/lang-javascript'),
    json: () => import('@codemirror/lang-json'),
    html: () => import('@codemirror/lang-html'),
    css: () => import('@codemirror/lang-css'),
    python: () => import('@codemirror/lang-python'),
    sql: () => import('@codemirror/lang-sql'),
    markdown: () => import('@codemirror/lang-markdown'),
    yaml: () => import('@codemirror/lang-yaml'),
    go: () => import('@codemirror/legacy-modes/mode/go'),
    shell: () => import('@codemirror/legacy-modes/mode/shell'),
    toml: () => import('@codemirror/legacy-modes/mode/toml'),
};
