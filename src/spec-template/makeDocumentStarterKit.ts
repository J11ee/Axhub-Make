import { renderNestedMarkdownContent } from '@tiptap/core';
import { ListItem, OrderedList } from '@tiptap/extension-list';
import { Slice } from '@tiptap/pm/model';
import { Plugin } from '@tiptap/pm/state';
import { StarterKit as BaseStarterKit } from '@tiptap/starter-kit';

interface MarkdownToken {
    type: string;
    text?: string;
    tokens?: MarkdownToken[];
    items?: MarkdownToken[];
}

interface MarkdownLexer {
    inlineTokens(source: string): MarkdownToken[];
    blockTokens(source: string): MarkdownToken[];
}

interface OrderedTokenizer {
    tokenize(source: string, tokens: MarkdownToken[], lexer: MarkdownLexer): MarkdownToken | undefined;
}

const DocumentListItem = ListItem.extend({
    renderMarkdown(
        node: unknown,
        helpers: { indent(line: string): string },
        context: { index: number; parentType?: string; meta: { parentAttrs?: { start?: number } } },
    ) {
        const prefix = context.parentType === 'orderedList'
            ? `${(context.meta.parentAttrs?.start ?? 1) + context.index}. `
            : '- ';
        const indent = ' '.repeat(prefix.length);
        return renderNestedMarkdownContent(node, { ...helpers, indent: (line: string) => indent + line }, prefix, context);
    },
});

function tokenizeDeferredInlineContent(tokens: MarkdownToken[], lexer: MarkdownLexer): MarkdownToken[] {
    for (const token of tokens) {
        // Markdown 3.19's block lexer defers inline tokens in nested ordered-list blocks.
        if ((token.type === 'paragraph' || token.type === 'text') && token.text && token.tokens?.length === 0) {
            token.tokens = lexer.inlineTokens(token.text);
        } else if (token.tokens) {
            tokenizeDeferredInlineContent(token.tokens, lexer);
        }
        if (token.items) tokenizeDeferredInlineContent(token.items, lexer);
    }
    return tokens;
}

const orderedTokenizer = OrderedList.config.markdownTokenizer as OrderedTokenizer;
const DocumentOrderedList = OrderedList.extend({
    markdownTokenizer: {
        ...orderedTokenizer,
        tokenize(source: string, tokens: MarkdownToken[], lexer: MarkdownLexer) {
            return orderedTokenizer.tokenize(source, tokens, {
                ...lexer,
                blockTokens: (block) => tokenizeDeferredInlineContent(lexer.blockTokens(block), lexer),
            });
        },
    },
});

export const StarterKit = BaseStarterKit.extend({
    addExtensions() {
        return [...(this.parent?.() ?? []), DocumentListItem, DocumentOrderedList];
    },
    addProseMirrorPlugins() {
        return [new Plugin({
            props: {
                handlePaste(view, event, slice) {
                    const html = event.clipboardData?.getData('text/html');
                    if (!html || /\bdata-pm-slice\s*=/iu.test(html)) return false;

                    // Keep external list edges closed so they cannot merge into a heading or paragraph.
                    const isList = (name?: string) => name === 'bulletList' || name === 'orderedList';
                    const start = isList(slice.content.firstChild?.type.name) ? 0 : slice.openStart;
                    const end = isList(slice.content.lastChild?.type.name) ? 0 : slice.openEnd;
                    if (start === slice.openStart && end === slice.openEnd) return false;
                    const listSlice = new Slice(slice.content, start, end);
                    view.dispatch(view.state.tr.replaceSelection(listSlice).setMeta('paste', true)
                        .setMeta('uiEvent', 'paste').scrollIntoView());
                    return true;
                },
            },
        })];
    },
}).configure({ listItem: false, orderedList: false });
