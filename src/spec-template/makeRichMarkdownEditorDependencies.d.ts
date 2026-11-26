declare module '@tiptap/core' {
    export const Mark: { create(config: any): any };
    export function mergeAttributes(...attributes: any[]): Record<string, unknown>;
    export function renderNestedMarkdownContent(node: any, helpers: any, prefix: string, context: any): string;
    export class Editor {
        constructor(options: any);
        commands: Record<string, (...args: any[]) => boolean>;
        readonly isEditable: boolean;
        readonly schema: import('@tiptap/pm/model').Schema;
        readonly state: import('@tiptap/pm/state').EditorState;
        readonly view: import('@tiptap/pm/state').EditorView;
        readonly extensionManager: { plugins: import('@tiptap/pm/state').Plugin[] };
        readonly markdown?: {
            parse(source: string): unknown;
            serialize(content: unknown): string;
        };
        isActive(name: string): boolean;
        getJSON(): any;
        getMarkdown(): string;
        destroy(): void;
    }
}

declare module '@tiptap/extension-highlight' {
    export const Highlight: { extend(config: any): { configure(options: any): any } };
}

declare module '@tiptap/extension-table' {
    export const Table: { extend(config: any): { configure(options: any): any } };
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
    export interface ProseMirrorNode {
        readonly text?: string;
        readonly content: Fragment;
        descendants(callback: (node: ProseMirrorNode, pos: number) => void): void;
        resolve(pos: number): ResolvedPos;
        toJSON(): any;
    }
    export interface ResolvedPos {
        readonly pos: number;
        readonly parentOffset: number;
        node(depth?: number): ProseMirrorNode;
        start(depth?: number): number;
        end(depth?: number): number;
    }
    export interface Schema {
        nodeFromJSON(json: unknown): ProseMirrorNode;
    }
    export class DOMSerializer {
        static fromSchema(schema: Schema): DOMSerializer;
        serializeFragment(fragment: Fragment): DocumentFragment;
    }
    export class DOMParser {
        static fromSchema(schema: Schema): DOMParser;
        parse(node: Node): ProseMirrorNode;
    }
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
    import type { ProseMirrorNode, ResolvedPos, Slice } from '@tiptap/pm/model';
    export class Selection {
        static findFrom(pos: ResolvedPos, direction: number): Selection | null;
        readonly from: number;
        readonly empty: boolean;
        readonly $from: ResolvedPos;
    }
    export interface EditorTransaction {
        setSelection(selection: Selection): EditorTransaction;
        scrollIntoView(): EditorTransaction;
    }
    export interface EditorState {
        readonly selection: Selection;
        readonly doc: ProseMirrorNode;
        readonly tr: EditorTransaction;
    }
    export interface EditorView {
        dispatch(transaction: EditorTransaction): void;
    }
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
        readonly props: { handleKeyDown?(view: EditorView, event: KeyboardEvent): boolean };
    }
}

declare module '@tiptap/pm/tables' {
    import type { ProseMirrorNode, ResolvedPos } from '@tiptap/pm/model';
    import type { EditorState } from '@tiptap/pm/state';
    export function isInTable(state: EditorState): boolean;
    export function selectionCell(state: EditorState): ResolvedPos;
    export class TableMap {
        static get(table: ProseMirrorNode): TableMap;
        nextCell(pos: number, axis: 'horiz' | 'vert', direction: -1 | 1): number | null;
    }
}

declare module 'tiptap-editor?make-document-editor' {
    export { SimpleEditor, type SimpleEditorProps } from 'tiptap-editor';
}
