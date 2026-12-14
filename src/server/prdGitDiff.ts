import { marked, type Token, type Tokens } from 'marked';
import { prdGitFieldColumn, type PrdFragment, type PrdGitChange } from '../common/prdGit.ts';
import type { PagePrdRecords } from '../common/pagePrdRecords.ts';

interface Block extends PrdFragment {
  scope: string;
  kind: string;
  position: number;
  table?: number;
  visibleText: string;
  visibleCells?: string[];
}

export const normalizePrdGitText = (text: string) => text.replace(/\s+/gu, ' ').trim()
  .replace(/(?<=[\p{Script=Han}。、！？；：，…]) (?=[\p{Script=Han}。、！？；：，…])/gu, '');

function decodeVisibleEntities(text: string): string {
  return text.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/giu, (entity, name: string) => {
    const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
    const lower = name.toLowerCase();
    if (Object.hasOwn(named, lower)) return named[lower as keyof typeof named];
    const value = lower.startsWith('#x') ? parseInt(lower.slice(2), 16) : Number(lower.slice(1));
    return value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : entity;
  });
}

function visibleTokens(tokens: Token[]): string {
  return tokens.map((token) => {
    if (token.type === 'br' || token.type === 'space' || token.type === 'hr') return ' ';
    if (token.type === 'list') return visibleTokens((token as Tokens.List).items) + ' ';
    if (token.type === 'paragraph' || token.type === 'blockquote' || token.type === 'list_item') {
      return visibleTokens(token.tokens) + ' ';
    }
    if (token.type === 'html') {
      return decodeVisibleEntities(token.text.replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1>/giu, '')
        .replace(/<\/?(?:br|div|p|li)\b[^>]*>/giu, ' ').replace(/<[^>]+>/gu, ''));
    }
    if ('tokens' in token && token.tokens) return visibleTokens(token.tokens);
    if (!('text' in token)) return '';
    return token.type === 'code' || token.type === 'codespan' || token.type === 'escape'
      ? token.text : decodeVisibleEntities(token.text);
  }).join('');
}

function visibleText(tokens: Token[]): string {
  return normalizePrdGitText(visibleTokens(tokens));
}

export function prdGitBlocks(source: string): Block[] {
  const result: Block[] = [];
  const headings: string[] = [];
  const counts = new Map<string, number>();
  const add = (scope: string, kind: string, fragment: PrdFragment, visible: string, table?: number, visibleCells?: string[]) => {
    const key = JSON.stringify([scope, kind]);
    const position = (counts.get(key) ?? 0) + 1;
    counts.set(key, position);
    if (visible || visibleCells) result.push({ ...fragment, scope, kind, position, table, visibleText: visible, visibleCells });
    return position;
  };

  const tokens = marked.lexer(source.replace(/\r\n?/gu, '\n'), { gfm: true });
  for (const token of tokens) {
    const scope = headings.filter(Boolean).join(' / ');
    if (token.type === 'heading') {
      const heading = token as Tokens.Heading;
      const visible = visibleText(heading.tokens);
      add(headings.slice(0, heading.depth - 1).filter(Boolean).join(' / '), '标题', { text: heading.raw.trim() }, visible);
      headings.length = heading.depth;
      headings[heading.depth - 1] = heading.text;
    } else if (token.type === 'table') {
      const table = token as Tokens.Table;
      const headers = table.header.map((cell) => cell.text);
      const visibleHeaders = table.header.map((cell) => visibleText(cell.tokens));
      const tableNumber = add(scope, '表头', { text: headers.join(' | '), cells: headers, headers }, visibleHeaders.join(' | '), undefined, visibleHeaders);
      const tableScope = [scope, '表格 ' + tableNumber].filter(Boolean).join(' / ');
      for (const row of table.rows) {
        const cells = row.map((cell) => cell.text);
        const visibleCells = row.map((cell) => visibleText(cell.tokens));
        add(tableScope, '表格行', { text: cells.join(' | '), cells, headers }, visibleCells.join(' | '), tableNumber, visibleCells);
      }
    } else if (token.type === 'list') {
      const visit = (list: Tokens.List, parent: string) => {
        if (list.ordered) {
          const number = String(list.start) + '.';
          add(parent, '有序列表起始编号', { text: number }, number);
        }
        for (const item of list.items) {
          const nested = item.tokens.filter((child): child is Tokens.List => child.type === 'list');
          const children = item.tokens.filter((child) => child.type !== 'list');
          const text = children.map((child) => child.raw).join('').trim();
          const prefix = item.task ? (item.checked ? '[x] ' : '[ ] ') : '';
          const visible = visibleText(children);
          add(parent, '列表项', { text: prefix + text }, prefix + visible);
          for (const child of nested) visit(child, [parent, text].filter(Boolean).join(' / '));
        }
      };
      visit(token as Tokens.List, scope);
    } else if (token.type !== 'space' && token.raw.trim()) {
      add(scope, token.type === 'paragraph' ? '段落' : '正文', { text: token.raw.trim() }, visibleText([token]));
    }
  }
  return result;
}

const signature = (block: Block) => JSON.stringify(block.visibleCells ?? block.visibleText);

export function prdGitFragmentVisibleSignature(fragment: PrdFragment, kind?: string) {
  if (fragment.cells) {
    const visibleCells = (cells: string[]) => cells.map((cell) => visibleText(marked.Lexer.lexInline(cell)));
    return JSON.stringify([visibleCells(fragment.cells), fragment.headers && visibleCells(fragment.headers)]);
  }
  if (kind === '有序列表起始编号') return JSON.stringify(fragment.text);
  const source = kind === '列表项' ? '- ' + fragment.text.replace(/\n/gu, '\n  ') : fragment.text;
  const blocks = prdGitBlocks(source).filter((block) => block.kind === kind);
  return blocks.length === 1 ? signature(blocks[0]) : undefined;
}

export const prdGitBlockLocation = (block: Block) => [block.scope, block.kind + ' ' + block.position].filter(Boolean).join(' / ');
export function prdGitBlockAnchor(blocks: Block[], index: number): PrdGitChange['anchor'] {
  const previous = blocks[index - 1]?.visibleText || undefined;
  const next = blocks[index + 1]?.visibleText || undefined;
  return previous || next ? { previous, next } : undefined;
}
function fragment(block: Block | undefined): PrdFragment | undefined {
  if (!block) return undefined;
  return { text: block.text, ...(block.cells ? { cells: block.cells, headers: block.headers } : {}) };
}

type Emit = (left?: Block, right?: Block) => void;
type Match = (left: Block, right: Block) => void;

function proseSpan(blocks: Block[]) {
  let text = '';
  const ranges = blocks.map(({ visibleText }) => {
    if (text && normalizePrdGitText(text.slice(-1) + ' ' + visibleText[0]).includes(' ')) text += ' ';
    const start = text.length;
    text += visibleText;
    return { start, end: text.length };
  });
  return { text, ranges };
}

function compareProseRun(before: Block[], after: Block[], emit: Emit, match: Match) {
  const left = proseSpan(before);
  const right = proseSpan(after);
  let prefix = 0;
  let suffix = 0;
  const overlap = Math.min(left.text.length, right.text.length);
  while (prefix < overlap && left.text[prefix] === right.text[prefix]) prefix++;
  while (suffix < overlap - prefix && left.text.at(-1 - suffix) === right.text.at(-1 - suffix)) suffix++;
  const leftChanges = before.filter((_, i) => left.ranges[i].end > prefix && left.ranges[i].start < left.text.length - suffix);
  const rightChanges = after.filter((_, i) => right.ranges[i].end > prefix && right.ranges[i].start < right.text.length - suffix);
  // Keep unchanged split/merged text available as context for a nearby removal.
  before.forEach((block, i) => {
    const range = left.ranges[i];
    const offset = range.end <= prefix ? 0 : range.start >= left.text.length - suffix ? right.text.length - left.text.length : undefined;
    if (offset === undefined) return;
    const next = right.ranges.findIndex(({ start, end }) => start <= range.start + offset && end > range.start + offset);
    if (next >= 0) match(block, after[next]);
  });
  if (leftChanges.length === rightChanges.length) {
    leftChanges.forEach((block, i) => emit(block, rightChanges[i]));
  } else {
    leftChanges.forEach((block) => emit(block));
    rightChanges.forEach((block) => emit(undefined, block));
  }
}

function compareGroup(before: Block[], after: Block[], emit: Emit, matchBlock: Match, tableRows = false) {
  const used = new Set<number>();
  const beforeKeys = before.map(signature);
  const afterKeys = after.map(signature);
  const length = Math.min(before.length, after.length);
  let prefix = 0;
  let suffix = 0;
  while (prefix < length && beforeKeys[prefix] === afterKeys[prefix]) prefix++;
  while (suffix < length - prefix && beforeKeys.at(-1 - suffix) === afterKeys.at(-1 - suffix)) suffix++;

  const beforeCounts = new Map<string, number>();
  for (const key of beforeKeys) {
    beforeCounts.set(key, (beforeCounts.get(key) ?? 0) + 1);
  }
  const afterCounts = new Map<string, number>();
  const afterByContent = new Map<string, number[]>();
  afterKeys.forEach((key, index) => {
    afterCounts.set(key, (afterCounts.get(key) ?? 0) + 1);
    if (index < prefix || index >= after.length - suffix) return;
    const matches = afterByContent.get(key) ?? [];
    matches.push(index);
    afterByContent.set(key, matches);
  });
  for (const matches of afterByContent.values()) matches.reverse();
  const unchanged = new Map<number, number>();
  const unmatched = before.filter((row, index) => {
    const match = index < prefix ? index : index >= before.length - suffix ? index + after.length - before.length
      : afterByContent.get(beforeKeys[index])?.pop();
    if (match === undefined) return true;
    used.add(match);
    unchanged.set(index, match);
    matchBlock(row, after[match]);
    return false;
  });
  // Compare relative order of unchanged unique content so insertion does not mark later rows as moved.
  const common = [...unchanged].filter(([i, j]) => beforeCounts.get(beforeKeys[i]) === 1 && afterCounts.get(afterKeys[j]) === 1);
  const afterRank = new Map([...common].sort((a, b) => a[1] - b[1]).map(([i], rank) => [i, rank]));
  common.forEach(([i, j], rank) => {
    if (afterRank.get(i) !== rank) emit(before[i], after[j]);
  });

  const remaining = after.filter((_, index) => !used.has(index));
  if (tableRows) {
    const oldColumn = Math.max(0, prdGitFieldColumn(before[0]?.headers?.map((header) => visibleText(marked.Lexer.lexInline(header)))));
    const newColumn = Math.max(0, prdGitFieldColumn(after[0]?.headers?.map((header) => visibleText(marked.Lexer.lexInline(header)))));
    const oldKey = (row: Block) => row.visibleCells?.[oldColumn];
    const newKey = (row: Block) => row.visibleCells?.[newColumn];
    for (const row of unmatched) {
      const key = oldKey(row);
      const match = key && before.filter((item) => oldKey(item) === key).length === 1
        && after.filter((item) => newKey(item) === key).length === 1
        ? remaining.findIndex((item) => newKey(item) === key) : -1;
      emit(row, match >= 0 ? remaining.splice(match, 1)[0] : undefined);
    }
    remaining.forEach((row) => emit(undefined, row));
    return;
  }

  let lastOld = -1;
  let lastNew = -1;
  for (const [oldIndex, newIndex] of [...unchanged, [before.length, after.length]]) {
    if (newIndex <= lastNew) continue;
    compareProseRun(
      before.slice(lastOld + 1, oldIndex).filter((_, i) => !unchanged.has(lastOld + 1 + i)),
      after.slice(lastNew + 1, newIndex).filter((_, i) => !used.has(lastNew + 1 + i)),
      emit,
      matchBlock,
    );
    lastOld = oldIndex;
    lastNew = newIndex;
  }
}

function collectGroups(blocks: Block[]) {
  const prose: Block[] = [];
  const tables: Block[][] = [];
  let currentTable: Block[] | undefined;
  for (const block of blocks) {
    if (block.kind === '表头') {
      currentTable = [block];
      tables.push(currentTable);
    } else if (block.table !== undefined) {
      currentTable!.push(block);
    } else {
      prose.push(block);
    }
  }
  return { prose, tables };
}

function compareTables(before: Block[][], after: Block[][], emit: Emit, match: Match) {
  const remaining = [...after];
  const unmatched = before.filter((table) => {
    const index = remaining.findIndex((next) => JSON.stringify(next.map(signature)) === JSON.stringify(table.map(signature)));
    if (index === -1) return true;
    const [next] = remaining.splice(index, 1);
    table.forEach((block, i) => match(block, next[i]));
    return false;
  });

  for (const table of unmatched) {
    const sameHeader = (other: Block[]) => signature(other[0]) === signature(table[0]);
    const matches = remaining.filter(sameHeader);
    // An inserted table can shift every ordinal. Pair by unique headers after matching unchanged tables.
    const next = unmatched.length === 1 && remaining.length === 1 ? remaining[0]
      : unmatched.filter(sameHeader).length === 1 && matches.length === 1 ? matches[0] : undefined;
    if (!next) {
      table.forEach((block) => emit(block));
      continue;
    }
    remaining.splice(remaining.indexOf(next), 1);
    if (!sameHeader(next)) emit(table[0], next[0]);
    else match(table[0], next[0]);
    compareGroup(table.slice(1), next.slice(1), emit, match, true);
  }
  remaining.forEach((table) => table.forEach((block) => emit(undefined, block)));
}

export function diffPrdSnapshots(before: PagePrdRecords, after: PagePrdRecords,
  trace?: (pageId: string, oldBlocks: Block[], newBlocks: Block[], matched: ReadonlyMap<Block, number>,
    pairs: ReadonlyArray<[Block | undefined, Block | undefined]>) => void): PrdGitChange[] {
  const changes: PrdGitChange[] = [];
  for (const pageId of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const oldText = before[pageId]?.content;
    const newText = after[pageId]?.content;
    if (oldText === newText) continue;
    const oldBlocks = prdGitBlocks(oldText ?? '');
    const newBlocks = prdGitBlocks(newText ?? '');
    const old = collectGroups(oldBlocks);
    const next = collectGroups(newBlocks);
    const pairs: Array<[Block | undefined, Block | undefined]> = [];
    const newIndices = new Map(newBlocks.map((block, index) => [block, index]));
    const matched = new Map<Block, number>();
    const match: Match = (left, right) => { matched.set(left, newIndices.get(right)!); };
    const emit: Emit = (left, right) => {
      pairs.push([left, right]);
      if (left && right) match(left, right);
    };
    compareGroup(old.prose, next.prose, emit, match);
    compareTables(old.tables, next.tables, emit, match);

    trace?.(pageId, oldBlocks, newBlocks, matched, pairs);
    const nextIndices = new Map<Block, number>();
    let following: number | undefined;
    for (let i = oldBlocks.length - 1; i >= 0; i--) {
      if (following !== undefined) nextIndices.set(oldBlocks[i], following);
      following = matched.get(oldBlocks[i]) ?? following;
    }
    const previousIndices = new Map<Block, number>();
    let preceding: number | undefined;
    for (const block of oldBlocks) {
      if (preceding !== undefined) previousIndices.set(block, preceding);
      preceding = matched.get(block) ?? preceding;
    }
    for (const [left, right] of pairs) {
      let anchor: PrdGitChange['anchor'];
      if (right) {
        anchor = prdGitBlockAnchor(newBlocks, newIndices.get(right)!);
      } else if (!newBlocks.length) {
        anchor = { empty: true };
      } else {
        const previousIndex = previousIndices.get(left!);
        const nextIndex = nextIndices.get(left!);
        const previous = previousIndex === undefined ? undefined : newBlocks[previousIndex].visibleText;
        const next = nextIndex === undefined ? undefined : newBlocks[nextIndex].visibleText;
        if (previous || next) anchor = { previous, next };
      }
      changes.push({
        id: String(changes.length + 1), pageId,
        kind: left && right ? 'modify' : right ? 'add' : 'remove',
        location: right ? prdGitBlockLocation(right) : '页面 PRD',
        ...(anchor ? { anchor } : {}),
        ...(right ? { before: fragment(left), after: fragment(right) } : {}),
      });
    }
    if (!oldBlocks.length && !newBlocks.length && (oldText === undefined || newText === undefined)) {
      changes.push({
        id: String(changes.length + 1), pageId, kind: oldText === undefined ? 'add' : 'remove', location: '页面 PRD',
        ...(oldText === undefined ? { after: { text: '' } } : { anchor: { empty: true } }),
      });
    }
  }
  return changes;
}
