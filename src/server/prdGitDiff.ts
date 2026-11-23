import { marked, type Token, type Tokens } from 'marked';
import type { PrdFragment, PrdGitChange } from '../common/prdGit.ts';
import type { PagePrdRecords } from '../common/pagePrdRecords.ts';

interface Block extends PrdFragment {
  scope: string;
  kind: string;
  position: number;
}

function blocks(source: string): Block[] {
  const result: Block[] = [];
  const headings: string[] = [];
  const counts = new Map<string, number>();
  const add = (scope: string, kind: string, fragment: PrdFragment) => {
    const key = JSON.stringify([scope, kind]);
    const position = (counts.get(key) ?? 0) + 1;
    counts.set(key, position);
    result.push({ ...fragment, scope, kind, position });
  };

  const tokens = marked.lexer(source.replace(/\r\n?/gu, '\n'), { gfm: true });
  for (const token of tokens) {
    const scope = headings.filter(Boolean).join(' / ');
    if (token.type === 'heading') {
      const heading = token as Tokens.Heading;
      add(headings.slice(0, heading.depth - 1).filter(Boolean).join(' / '), '标题', { text: heading.raw.trim() });
      headings.length = heading.depth;
      headings[heading.depth - 1] = heading.text;
    } else if (token.type === 'table') {
      const table = token as Tokens.Table;
      const headers = table.header.map((cell) => cell.text);
      add(scope, '表头', { text: headers.join(' | '), cells: headers, headers });
      const tableScope = [scope, '表格 ' + counts.get(JSON.stringify([scope, '表头']))].filter(Boolean).join(' / ');
      for (const row of table.rows) {
        const cells = row.map((cell) => cell.text);
        add(tableScope, '表格行', { text: cells.join(' | '), cells, headers });
      }
    } else if (token.type === 'list') {
      const visit = (list: Tokens.List, parent: string) => {
        for (const item of list.items) {
          const nested = item.tokens.filter((child): child is Tokens.List => child.type === 'list');
          const text = item.tokens.filter((child) => child.type !== 'list').map((child: Token) => child.raw).join('').trim();
          add(parent, '列表项', { text: item.task ? (item.checked ? '[x] ' : '[ ] ') + text : text });
          for (const child of nested) visit(child, [parent, text].filter(Boolean).join(' / '));
        }
      };
      visit(token as Tokens.List, scope);
    } else if (token.type !== 'space' && token.raw.trim()) {
      add(scope, token.type === 'paragraph' ? '段落' : token.type === 'def' ? '链接定义' : '正文', { text: token.raw.trim() });
    }
  }
  for (const [key, link] of Object.entries(tokens.links)) {
    add('引用链接', '链接定义', { text: '[' + key + ']: ' + link.href + (link.title ? ' "' + link.title + '"' : '') });
  }
  return result;
}

const signature = (block: Block) => JSON.stringify(block.cells ?? block.text);
function fragment(block: Block | undefined): PrdFragment | undefined {
  if (!block) return undefined;
  return { text: block.text, ...(block.cells ? { cells: block.cells, headers: block.headers } : {}) };
}

function compareGroup(before: Block[], after: Block[], emit: (left?: Block, right?: Block) => void) {
  const originalBefore = before.length;
  const originalAfter = after.length;
  const used = new Set<number>();
  const beforeCounts = new Map<string, number>();
  for (const row of before) {
    const key = signature(row);
    beforeCounts.set(key, (beforeCounts.get(key) ?? 0) + 1);
  }
  const afterByContent = new Map<string, number[]>();
  after.forEach((row, index) => {
    const key = signature(row);
    const matches = afterByContent.get(key) ?? [];
    matches.push(index);
    afterByContent.set(key, matches);
  });
  const uniqueAfter = new Set([...afterByContent].filter(([, matches]) => matches.length === 1).map(([key]) => key));
  const unchanged = new Map<number, number>();
  const unmatched = before.filter((row, index) => {
    const matches = afterByContent.get(signature(row));
    const match = matches?.pop();
    if (match === undefined) return true;
    used.add(match);
    unchanged.set(index, match);
    return false;
  });
  // Compare relative order of unchanged unique content so insertion does not mark later rows as moved.
  const common = [...unchanged].filter(([i, j]) => beforeCounts.get(signature(before[i])) === 1 && uniqueAfter.has(signature(after[j])));
  const afterRank = new Map([...common].sort((a, b) => a[1] - b[1]).map(([i], rank) => [i, rank]));
  common.forEach(([i, j], rank) => {
    if (afterRank.get(i) !== rank) emit(before[i], after[j]);
  });

  const remaining = after.filter((_, index) => !used.has(index));
  if (before[0]?.kind === '表格行' || after[0]?.kind === '表格行') {
    for (const row of unmatched) {
      const key = row.cells?.[0]?.trim();
      const match = key && before.filter((item) => item.cells?.[0]?.trim() === key).length === 1
        && after.filter((item) => item.cells?.[0]?.trim() === key).length === 1
        ? remaining.findIndex((item) => item.cells?.[0]?.trim() === key) : -1;
      emit(row, match >= 0 ? remaining.splice(match, 1)[0] : undefined);
    }
  } else if (originalBefore === originalAfter && unmatched.length === 1 && remaining.length === 1
    && unmatched[0].position === remaining[0].position) {
    emit(unmatched[0], remaining.pop());
  } else {
    unmatched.forEach((row) => emit(row));
  }
  remaining.forEach((row) => emit(undefined, row));
}

export function diffPrdSnapshots(before: PagePrdRecords, after: PagePrdRecords): PrdGitChange[] {
  const changes: PrdGitChange[] = [];
  for (const pageId of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const oldText = before[pageId]?.content;
    const newText = after[pageId]?.content;
    if (oldText === newText) continue;
    const groups = new Map<string, [Block[], Block[]]>();
    [oldText, newText].forEach((source, side) => {
      for (const block of blocks(source ?? '')) {
        const key = JSON.stringify([block.scope, block.kind]);
        const group = groups.get(key) ?? [[], []];
        group[side].push(block);
        groups.set(key, group);
      }
    });
    const emit = (left?: Block, right?: Block) => {
      const block = (right ?? left)!;
      changes.push({
        id: String(changes.length + 1), pageId,
        kind: left && right ? 'modify' : right ? 'add' : 'remove',
        location: [block.scope, block.kind + ' ' + block.position].filter(Boolean).join(' / '),
        before: fragment(left), after: fragment(right),
      });
    };
    for (const [left, right] of groups.values()) compareGroup(left, right, emit);
    if (!groups.size && (oldText === undefined || newText === undefined)) {
      changes.push({
        id: String(changes.length + 1), pageId, kind: oldText === undefined ? 'add' : 'remove', location: '页面 PRD',
        ...(oldText === undefined ? { after: { text: '' } } : { before: { text: '' } }),
      });
    }
  }
  return changes;
}
