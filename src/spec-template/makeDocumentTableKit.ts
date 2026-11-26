import { Table, TableKit as BaseTableKit } from '@tiptap/extension-table';
import type { Editor } from '@tiptap/core';
import { Selection } from '@tiptap/pm/state';
import { isInTable, selectionCell, TableMap } from '@tiptap/pm/tables';
import { MarkdownTextColor } from './markdownTextColor';
import { documentTableMarkdown } from './makeDocumentTableMarkdown';

type Direction = 'left' | 'right' | 'up' | 'down';

function navigateTable(editor: Editor, direction: Direction): boolean {
    const { state } = editor;
    if (!editor.isEditable || !isInTable(state)) return false;

    const { selection } = state;
    const horizontal = direction === 'left' || direction === 'right';
    if (horizontal && selection.empty && selection.$from.parentOffset === 0 && editor.isActive('listItem')) {
        if (direction === 'right') editor.commands.sinkListItem('listItem');
        else editor.commands.liftListItem('listItem');
        return true;
    }

    const cell = selectionCell(state);
    const table = cell.node(-1);
    const tableStart = cell.start(-1);
    const step = direction === 'left' || direction === 'up' ? -1 : 1;
    const next = TableMap.get(table).nextCell(cell.pos - tableStart, horizontal ? 'horiz' : 'vert', step);
    if (next !== null) {
        const cellContent = state.doc.resolve(tableStart + next + 1);
        const target = Selection.findFrom(cellContent, 1);
        if (target && target.from < cellContent.end()) {
            editor.view.dispatch(state.tr.setSelection(target).scrollIntoView());
        }
    }
    // Consume edge keys and failed list operations before native Tab can wrap or append a row.
    return true;
}

export const TableKit = BaseTableKit.extend({
    addExtensions() {
        const DocumentTable = Table.extend(documentTableMarkdown)
            .configure({ resizable: true, cellMinWidth: 80 });
        return [...(this.parent?.() ?? []), DocumentTable, MarkdownTextColor];
    },
    // TableKit's native Tab handler must run after the document-specific shortcuts.
    priority: 110,
    addKeyboardShortcuts(this: { editor: Editor }) {
        return {
            Tab: () => navigateTable(this.editor, 'right'),
            'Shift-Tab': () => navigateTable(this.editor, 'left'),
            'Alt-Enter': () => navigateTable(this.editor, 'down'),
            'Shift-Alt-Enter': () => navigateTable(this.editor, 'up'),
        };
    },
}).configure({ table: false });

export const MakeDocumentTableKit = TableKit;
