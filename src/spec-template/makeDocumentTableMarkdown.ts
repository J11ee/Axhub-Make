import type { Editor } from '@tiptap/core';
import { Markdown as BaseMarkdown } from '@tiptap/markdown';
import { DOMParser, DOMSerializer, type Schema } from '@tiptap/pm/model';

interface Cell {
    type: string;
    attrs?: { colwidth?: number[] | null };
    content?: Array<{ type: string; content?: Array<{ type: string }> }>;
}

interface Table {
    type: 'table';
    content: Array<{ type: string; content?: Cell[] }>;
}

interface CellToken {
    text: string;
    tokens: unknown[];
}

interface TableToken {
    header: CellToken[];
    rows: CellToken[][];
}

interface RenderHelpers {
    renderChildren(nodes: Cell['content']): string;
}

const cellMarker = 'data-axhub-table-cell';
const richCellPattern = /^<div data-axhub-table-cell="\d*">.*<\/div>$/u;

let schema: Schema;

function withTableSchema<Result>(current: Schema, run: () => Result): Result {
    const previous = schema;
    schema = current;
    try {
        return run();
    } finally {
        schema = previous;
    }
}

export const Markdown = BaseMarkdown.extend({
    onBeforeCreate(this: { editor: Editor; parent(): void }) {
        const { editor } = this;
        // MarkdownManager flattens the extension kit again, so its handlers
        // need the originating editor schema during each synchronous conversion.
        withTableSchema(editor.schema, () => this.parent());
        const manager = editor.markdown;
        if (!manager) return;

        const { parse, serialize } = manager;
        manager.parse = (source) => withTableSchema(editor.schema, () => parse.call(manager, source));
        manager.serialize = (content) => withTableSchema(editor.schema, () => serialize.call(manager, content));
    },
});

export const documentTableMarkdown = {
    renderMarkdown(this: { parent(node: Table, helpers: RenderHelpers): string }, node: Table, helpers: RenderHelpers) {
        const richCells = new Map<Cell['content'], string>();
        const content = node.content.map((row, rowIndex) => ({
            ...row,
            content: row.content?.map((cell) => {
                const blocks = cell.content ?? [];
                const width = rowIndex === 0 ? cell.attrs?.colwidth?.[0] : undefined;
                const inlineOnly = blocks.length === 1 && blocks[0].type === 'paragraph' &&
                    !blocks[0].content?.some((child) => child.type === 'hardBreak');
                if (!width && inlineOnly) return cell;

                const wrapper = document.createElement('div');
                wrapper.setAttribute(cellMarker, width ? String(width) : '');
                wrapper.append(DOMSerializer.fromSchema(schema).serializeFragment(schema.nodeFromJSON(cell).content));
                // Keep rich cells inside their original GFM row, including literal pipes.
                const encoded = wrapper.outerHTML
                    .replace(/[|\r\n\t]/gu, (char) => '&#' + char.charCodeAt(0) + ';')
                    .replace(/ {2,}/gu, (spaces) => '&#32;'.repeat(spaces.length));
                const placeholder = [{ type: 'paragraph' }];
                richCells.set(placeholder, encoded);
                return { ...cell, content: placeholder };
            }),
        }));
        if (!richCells.size) return this.parent(node, helpers);
        return this.parent({ ...node, content }, {
            ...helpers,
            renderChildren: (nodes) => richCells.get(nodes) ?? helpers.renderChildren(nodes),
        });
    },
    parseMarkdown(this: { parent(token: TableToken, helpers: unknown): Table }, token: TableToken, helpers: unknown) {
        const stripRichTokens = (cells: CellToken[]) => cells.map((cell) =>
            richCellPattern.test(cell.text) ? { ...cell, tokens: [] } : cell);
        const table = this.parent({
            ...token,
            header: stripRichTokens(token.header),
            rows: token.rows.map(stripRichTokens),
        }, helpers);
        const widths: number[] = [];
        [token.header, ...token.rows].forEach((row, rowIndex) => {
            row.forEach(({ text }, column) => {
                if (!richCellPattern.test(text)) return;
                const template = document.createElement('template');
                template.innerHTML = text;
                const wrapper = template.content.firstElementChild!;
                const cell = table.content[rowIndex].content![column];
                cell.content = DOMParser.fromSchema(schema).parse(wrapper).toJSON().content;
                const width = Number(wrapper.getAttribute(cellMarker));
                if (Number.isSafeInteger(width) && width > 0) widths[column] = width;
            });
        });
        for (const row of table.content) {
            row.content?.forEach((cell, column) => {
                const width = widths[column];
                if (width) cell.attrs = { ...cell.attrs, colwidth: [width] };
            });
        }
        return table;
    },
};
