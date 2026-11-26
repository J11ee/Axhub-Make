import { Editor } from '@tiptap/core';
import { Markdown } from './makeDocumentTableMarkdown';
import { StarterKit } from './makeDocumentStarterKit';
import { describe, expect, it } from 'vitest';
import { MakeDocumentTableKit } from './makeDocumentTableKit';
import { Highlight } from './makeDocumentHighlight';
import { markdownHighlightTag } from '../common/markdown/markdownHighlight';

function createEditor(content: unknown, contentType: 'json' | 'markdown' = 'json') {
    return new Editor({
        extensions: [
            Markdown,
            StarterKit,
            MakeDocumentTableKit,
            Highlight.configure({ multicolor: true }),
        ],
        content,
        contentType,
    });
}

function getOnlyTextNode(editor: Editor) {
    const document = editor.getJSON();
    return document.content?.flatMap((block: any) => block.content || [])
        .find((node: any) => node.type === 'text');
}

describe('PRD Markdown color extensions', () => {
    it.each([
        ['gray', '#f8f8f7'], ['brown', '#f4eeee'], ['orange', '#fbecdd'],
        ['yellow', '#fef9c3'], ['green', '#dcfce7'], ['blue', '#e0f2fe'],
        ['purple', '#f3e8ff'], ['pink', '#fcf1f6'], ['red', '#ffe4e6'],
    ])('keeps the %s palette color after saving and reopening', (preset, color) => {
        const paletteValue = `var(--tt-color-highlight-${preset})`;
        const editor = createEditor('可选处理人', 'markdown');
        editor.commands.selectAll();
        expect(editor.commands.setHighlight({ color: paletteValue })).toBe(true);
        expect(editor.commands.setTextColor('#c62828')).toBe(true);

        const markdown = editor.getMarkdown();
        expect(markdown).toContain(markdownHighlightTag(color));
        const reopened = createEditor(markdown, 'markdown');
        expect(getOnlyTextNode(reopened)?.marks).toEqual(expect.arrayContaining([
            { type: 'highlight', attrs: { color: paletteValue } },
            { type: 'textColor', attrs: { color: '#c62828' } },
        ]));
        expect(reopened.getMarkdown()).toBe(markdown);
        reopened.commands.selectAll();
        expect(reopened.commands.unsetHighlight()).toBe(true);
        expect(reopened.getMarkdown()).not.toContain('<mark');
        expect(reopened.getMarkdown()).toContain('data-axhub-text-color="#c62828"');

        reopened.destroy();
        editor.destroy();
    });

    it('round-trips the table created and resized by real TableKit commands', () => {
        const editor = createEditor('页面 PRD', 'markdown');
        expect(editor.commands.insertTable({ rows: 2, cols: 2, withHeaderRow: true })).toBe(true);
        expect(editor.commands.addRowAfter()).toBe(true);
        expect(editor.commands.addColumnAfter()).toBe(true);

        const markdown = editor.getMarkdown();
        expect(markdown).not.toContain('data-axhub-table-cell');
        const reopened = createEditor(markdown, 'markdown');
        const table = reopened.getJSON().content?.find((node: { type?: string }) => node.type === 'table');
        expect(table?.content).toHaveLength(3);
        expect(table?.content?.every((row: { content?: unknown[] }) => row.content?.length === 3)).toBe(true);

        reopened.destroy();
        editor.destroy();
    });

    it('round-trips text color inside the native background highlight syntax', () => {
        const editor = createEditor({
            type: 'doc',
            content: [{
                type: 'paragraph',
                content: [{
                    type: 'text',
                    text: 'Colored text',
                    marks: [{ type: 'highlight' }],
                }],
            }],
        });
        editor.commands.selectAll();
        expect(editor.commands.setTextColor('#c62828')).toBe(true);

        const markdown = editor.getMarkdown();
        expect(markdown).toContain('==');
        expect(markdown).toContain('data-axhub-text-color="#c62828"');

        const reopened = createEditor(markdown, 'markdown');
        const marks = getOnlyTextNode(reopened)?.marks || [];
        expect(marks).toContainEqual({ type: 'highlight', attrs: { color: null } });
        expect(marks).toContainEqual({ type: 'textColor', attrs: { color: '#c62828' } });
        expect(reopened.getMarkdown()).toBe(markdown);

        reopened.destroy();
        editor.destroy();
    });

    it('clears only the text color while keeping the native background highlight mark', () => {
        const editor = createEditor({
            type: 'doc',
            content: [{
                type: 'paragraph',
                content: [{
                    type: 'text',
                    text: 'Highlighted text',
                    marks: [
                        { type: 'highlight' },
                        { type: 'textColor', attrs: { color: '#c62828' } },
                    ],
                }],
            }],
        });
        editor.commands.selectAll();
        expect(editor.commands.unsetTextColor()).toBe(true);

        const markdown = editor.getMarkdown();
        expect(markdown).toBe('==Highlighted text==');
        expect(markdown).not.toContain('data-axhub-text-color');
        expect(getOnlyTextNode(editor)?.marks).toContainEqual({
            type: 'highlight',
            attrs: { color: null },
        });

        editor.destroy();
    });

    it('keeps the built-in ==highlight== syntax for highlights without a color', () => {
        const editor = createEditor('==Highlighted text==', 'markdown');

        expect(editor.getMarkdown()).toBe('==Highlighted text==');
        expect(getOnlyTextNode(editor)?.marks).toContainEqual({
            type: 'highlight',
            attrs: { color: null },
        });

        editor.destroy();
    });
});

describe('PRD Markdown lists', () => {
    const mixedList = [
        '9. Parent',
        '',
        '   Second **paragraph**',
        '   - Child',
        '     - Grandchild',
        '10. Next parent',
        '    - [Next child](https://example.com)',
    ].join('\n');

    it('preserves mixed nesting, multi-digit numbering and additional paragraphs after save', () => {
        const editor = createEditor(mixedList, 'markdown');
        expect(editor.getMarkdown()).toBe(mixedList);
        const [first, second] = editor.getJSON().content[0].content;
        expect(first.content.map((node: { type: string }) => node.type))
            .toEqual(['paragraph', 'paragraph', 'bulletList']);
        expect(first.content[1].content[1].marks).toContainEqual({ type: 'bold' });
        expect(first.content[2].content[0].content[1].type).toBe('bulletList');
        expect(second.content[1].content[0].content[0].content[0].marks[0].type).toBe('link');
        const reopened = createEditor(editor.getMarkdown(), 'markdown');
        expect(reopened.getJSON()).toEqual(editor.getJSON());
        reopened.destroy();
        editor.destroy();
    });

    it.each([
        ['1. Parent\n  - Child', '1. Parent\n   - Child'],
        ['a. Parent\n   - Child\nb. Parent 2', '1. Parent\n   - Child\n2. Parent 2'],
        ['- Parent\n\n  - Child\n\n- Parent 2', '- Parent\n  - Child\n- Parent 2'],
    ])('normalizes %j to %j', (source, expected) => {
        const editor = createEditor(source, 'markdown');
        expect(editor.getMarkdown()).toBe(expected);
        editor.destroy();
    });
});

describe('Document table keyboard interaction', () => {
    function paragraph(text: string) {
        return { type: 'paragraph', content: [{ type: 'text', text }] };
    }

    function tableEditor() {
        const list = {
            type: 'bulletList',
            content: ['parent', 'child'].map((text) => ({ type: 'listItem', content: [paragraph(text)] })),
        };
        return createEditor({
            type: 'doc',
            content: [paragraph('outside'), {
                type: 'table',
                content: [['A1', 'B1'], ['A2', 'B2']].map((row, index) => ({
                    type: 'tableRow',
                    content: row.map((text) => ({
                        type: index === 0 ? 'tableHeader' : 'tableCell',
                        content: text === 'A2' ? [list] : [paragraph(text)],
                    })),
                })),
            }],
        });
    }

    function textPos(editor: Editor, text: string) {
        let position = -1;
        editor.state.doc.descendants((node, pos) => {
            if (node.text === text) position = pos;
        });
        expect(position).toBeGreaterThanOrEqual(0);
        return position;
    }

    function press(editor: Editor, key: string, modifiers: Partial<KeyboardEvent> = {}) {
        const event = { key, altKey: false, shiftKey: false, ctrlKey: false, metaKey: false, ...modifiers };
        return editor.extensionManager.plugins.some((plugin) =>
            plugin.props.handleKeyDown?.(editor.view, event as KeyboardEvent));
    }

    it('gives list indentation priority at the start, and jumps right from the same item at the end', () => {
        const editor = tableEditor();
        const before = editor.getJSON();
        editor.commands.setTextSelection(textPos(editor, 'child'));
        expect(press(editor, 'Tab')).toBe(true);
        const parent = editor.getJSON().content[1].content[1].content[0].content[0].content[0];
        expect(parent.content[1].content[0].content[0]).toEqual(paragraph('child'));
        expect(press(editor, 'Tab', { shiftKey: true })).toBe(true);
        expect(editor.getJSON()).toEqual(before);

        editor.commands.setTextSelection(textPos(editor, 'child') + 'child'.length);
        expect(press(editor, 'Tab')).toBe(true);
        expect(editor.state.selection.from).toBe(textPos(editor, 'B2'));
        expect(editor.getJSON()).toEqual(before);
        editor.destroy();
    });

    it('does not jump when the first list item cannot be indented', () => {
        const editor = tableEditor();
        const before = editor.getJSON();
        const position = textPos(editor, 'parent');
        editor.commands.setTextSelection(position);
        expect(press(editor, 'Tab')).toBe(true);
        expect(editor.state.selection.from).toBe(position);
        expect(editor.getJSON()).toEqual(before);
        editor.destroy();
    });

    it('uses grid navigation when text is selected from the start of a list item', () => {
        const editor = tableEditor();
        const from = textPos(editor, 'child');
        editor.commands.setTextSelection({ from, to: from + 2 });
        expect(press(editor, 'Tab')).toBe(true);
        expect(editor.state.selection.from).toBe(textPos(editor, 'B2'));
        editor.destroy();
    });

    it.each([
        ['B1', 'Tab', {}, 'B1'],
        ['B2', 'Tab', {}, 'B2'],
        ['A1', 'Tab', { shiftKey: true }, 'A1'],
        ['B1', 'Tab', { shiftKey: true }, 'A1'],
        ['B1', 'Enter', { altKey: true }, 'B2'],
        ['B2', 'Enter', { altKey: true }, 'B2'],
        ['B2', 'Enter', { altKey: true, shiftKey: true }, 'B1'],
        ['B1', 'Enter', { altKey: true, shiftKey: true }, 'B1'],
    ] as const)('handles %s %s %j within the grid', (from, key, modifiers, to) => {
        const editor = tableEditor();
        const before = editor.getJSON();
        const start = textPos(editor, from) + 1;
        editor.commands.setTextSelection(start);
        expect(press(editor, key, modifiers)).toBe(true);
        expect(editor.state.selection.from).toBe(from === to ? start : textPos(editor, to));
        expect(editor.getJSON()).toEqual(before);
        editor.destroy();
    });

    it.each([
        ['A1', {}, ['paragraph', 'paragraph']],
        ['A1', { shiftKey: true }, ['paragraph']],
        ['child', {}, ['listItem', 'listItem', 'listItem']],
    ] as const)('keeps Enter variants within the cell at %s %j', (text, modifiers, expected) => {
        const editor = tableEditor();
        editor.commands.setTextSelection(textPos(editor, text) + 1);
        expect(press(editor, 'Enter', modifiers)).toBe(true);
        const [header, body] = editor.getJSON().content[1].content;
        const content = text === 'child' ? body.content[0].content[0].content : header.content[0].content;
        expect(content.map((node: { type: string }) => node.type)).toEqual(expected);
        if ('shiftKey' in modifiers) {
            expect(content[0].content.map((node: { type: string }) => node.type))
                .toEqual(['text', 'hardBreak', 'text']);
        }
        editor.destroy();
    });

    it('leaves table shortcuts available to the rest of the editor outside tables', () => {
        const editor = tableEditor();
        editor.commands.setTextSelection(textPos(editor, 'outside') + 1);
        expect(press(editor, 'Tab')).toBe(false);
        expect(press(editor, 'Enter', { altKey: true })).toBe(false);
        editor.destroy();
    });
});
