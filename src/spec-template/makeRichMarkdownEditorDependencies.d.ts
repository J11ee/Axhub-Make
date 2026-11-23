declare module '@tiptap/core' {
    export const Mark: { create(config: any): any };
    export function mergeAttributes(...attributes: any[]): Record<string, unknown>;
    export function renderNestedMarkdownContent(node: any, helpers: any, prefix: string, context: any): string;
    export class Editor {
        constructor(options: any);
        commands: Record<string, (...args: any[]) => boolean>;
        getJSON(): any;
        getMarkdown(): string;
        destroy(): void;
    }
}

declare module '@tiptap/extension-highlight' {
    export const Highlight: { extend(config: any): { configure(options: any): any } };
}

declare module '@tiptap/extension-table' {
    export const TableKit: { extend(config: any): any };
}

declare module '@tiptap/markdown' {
    export const Markdown: any;
}

declare module '@tiptap/starter-kit' {
    export const StarterKit: any;
}

declare module '@tiptap/extension-list' {
    export const ListItem: { extend(config: any): any };
    export const OrderedList: {
        extend(config: any): any;
        config: { markdownTokenizer: unknown };
    };
}

declare module '@tiptap/pm/model' {
    interface Fragment {
        firstChild: { type: { name: string } } | null;
        lastChild: { type: { name: string } } | null;
    }
    export class Slice {
        constructor(content: Fragment, openStart: number, openEnd: number);
        readonly content: Fragment;
        readonly openStart: number;
        readonly openEnd: number;
    }
}

declare module '@tiptap/pm/state' {
    import type { Slice } from '@tiptap/pm/model';
    interface PasteTransaction {
        replaceSelection(slice: Slice): PasteTransaction;
        setMeta(key: string, value: unknown): PasteTransaction;
        scrollIntoView(): PasteTransaction;
    }
    interface PasteView {
        state: { tr: PasteTransaction };
        dispatch(transaction: PasteTransaction): void;
    }
    export class Plugin {
        constructor(spec: { props: { handlePaste(view: PasteView, event: ClipboardEvent, slice: Slice): boolean } });
    }
}

declare module 'tiptap-editor?make-document-editor' {
    export { SimpleEditor, type SimpleEditorProps } from 'tiptap-editor';
}
