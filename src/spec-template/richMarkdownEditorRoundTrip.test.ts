import { Editor } from '@tiptap/core';
import { Markdown } from '@tiptap/markdown';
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
