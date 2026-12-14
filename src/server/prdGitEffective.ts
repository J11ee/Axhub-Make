import type { PagePrdRecords } from '../common/pagePrdRecords.ts';
import type { PrdGitChange, PrdGitRelease } from '../common/prdGit.ts';
import { diffPrdSnapshots, prdGitBlockAnchor, prdGitBlockLocation, prdGitBlocks } from './prdGitDiff.ts';
import { diffReleaseSource, type readReleaseSource } from './prdGitSource.ts';
import { PrdGitError } from './prdGitWorkspace.ts';

type Source = Awaited<ReturnType<typeof readReleaseSource>>;
type Snapshot = { records: PagePrdRecords; source?: Source };
type Step = Snapshot & { hash: string; record: boolean; source: Source };
type Block = ReturnType<typeof prdGitBlocks>[number];
type Change = PrdGitChange;
type Page = NonNullable<ReturnType<Source['pages']['get']>>;
type File = string | Buffer | undefined;

function equalFile(left: File, right: File) {
  return Buffer.isBuffer(left) && Buffer.isBuffer(right) ? left.equals(right) : left === right;
}

function equalBlock(left: Block, right: Block) {
  return left.kind === right.kind && left.visibleText === right.visibleText
    && JSON.stringify(left.visibleCells) === JSON.stringify(right.visibleCells);
}

function fragment(block: Block) {
  return { text: block.text, ...(block.cells ? { cells: block.cells, headers: block.headers } : {}) };
}

function overlapError(pageId: string, hash: string) {
  return new PrdGitError('页面「' + pageId + '」在提交 ' + hash + ' 中的交叉修改无法可靠区分，请调整提交选择后重试。', 409);
}

function span(before: string, after: string) {
  let start = 0;
  let suffix = 0;
  while (start < before.length && before[start] === after[start]) start++;
  while (suffix < Math.min(before.length, after.length) - start
    && before.at(-1 - suffix) === after.at(-1 - suffix)) suffix++;
  return { start, end: before.length - suffix, replacement: after.slice(start, after.length - suffix) };
}

function mergeIgnored(old: Block, current: Block, next: Block, fail: () => never): Block {
  if (equalBlock(current, next)) return old;
  if (equalBlock(old, next) || equalBlock(old, current)) return next;
  if (old.visibleCells && current.visibleCells && next.visibleCells) {
    if (old.visibleCells.length !== next.visibleCells.length || current.visibleCells.length !== next.visibleCells.length
      || (next.kind !== '表头' && JSON.stringify(old.headers) !== JSON.stringify(next.headers))) return fail();
    const keep = next.visibleCells.map((cell, i) => cell === current.visibleCells![i]);
    const cells = next.cells!.map((cell, i) => keep[i] ? old.cells![i] : cell);
    const visibleCells = next.visibleCells.map((cell, i) => keep[i] ? old.visibleCells![i] : cell);
    return { ...next, text: cells.join(' | '), visibleText: visibleCells.join(' | '), cells, visibleCells,
      headers: next.kind === '表头' ? cells : next.headers };
  }
  if (old.kind !== current.kind || current.kind !== next.kind) return fail();
  const recorded = span(current.visibleText, old.visibleText);
  const ignored = span(current.visibleText, next.visibleText);
  if (ignored.start <= recorded.start && ignored.end >= recorded.end) {
    const recordedText = current.visibleText.slice(recorded.start, recorded.end);
    // A shared character in the replaced span could be surviving recorded content.
    if ([...recordedText].some((char) => /[\p{L}\p{N}]/u.test(char) && ignored.replacement.includes(char))) return fail();
    return next;
  }
  if (ignored.end <= recorded.start || ignored.start >= recorded.end) {
    if ([old, current, next].some((block) => block.text !== block.visibleText)) return fail();
    const offset = ignored.start >= recorded.end ? old.text.length - current.text.length : 0;
    const text = old.text.slice(0, ignored.start + offset) + ignored.replacement + old.text.slice(ignored.end + offset);
    return { ...next, text, visibleText: text };
  }
  return fail();
}

interface LiveBlock {
  identity: number;
  before: Block | undefined;
  movedAcross?: Set<number>;
}
interface Removal {
  block: Block;
  gap: number;
}
interface DocumentState {
  live: LiveBlock[];
  removed: Removal[];
  emptyChange?: Change;
  nextIdentity: number;
  hash: string;
}

function updateDocument(state: DocumentState, pageId: string, step: Step, oldBlocks: Block[], newBlocks: Block[],
  traced: ReadonlyMap<Block, number>, emitted: ReadonlyArray<[Block | undefined, Block | undefined]>) {
  const matched = new Map(traced);
  const pairs = [...emitted];
  const unpairedOld = emitted.flatMap(([left, right]) => left && !right && !matched.has(left) ? [left] : []);
  const unpairedNew = emitted.flatMap(([left, right]) => !left && right ? [right] : []);
  const isRelated = (left: Block, right: Block) => {
    if (left.kind !== '段落' || right.kind !== left.kind || right.scope !== left.scope) return false;
    const extent = span(left.visibleText, right.visibleText);
    const shared = left.visibleText.length - extent.end + extent.start;
    return shared >= 4 && shared > Math.max(left.visibleText.length, right.visibleText.length) / 2;
  };
  // A prose run can report edits as remove/add when an adjacent paragraph is also inserted or removed.
  for (const left of unpairedOld) {
    const candidates = unpairedNew.filter((right) => isRelated(left, right));
    if (candidates.length !== 1 || unpairedOld.filter((old) => isRelated(old, candidates[0])).length !== 1) continue;
    const right = candidates[0];
    matched.set(left, newBlocks.indexOf(right));
    pairs.push([left, right]);
  }
  const fail = () => { throw overlapError(pageId, step.hash); };
  const next: LiveBlock[] = newBlocks.map((block) => ({ identity: state.nextIdentity++, before: block }));
  const oldIndices = new Map(oldBlocks.map((block, index) => [block, index]));
  const changed = new Set(pairs.flatMap(([left, right]) => left && right ? [left] : []));
  const added = new Set(pairs.flatMap(([left, right]) => !left && right ? [right] : []));
  const forward = oldBlocks.map((block) => matched.get(block));
  function relocate(gap: number) {
    const previous = forward.slice(0, gap).reverse().find((index) => index !== undefined);
    const following = forward.slice(gap).find((index) => index !== undefined);
    if (following !== undefined) return following;
    if (previous !== undefined) return previous + 1;
    return 0;
  }

  for (const removal of state.removed) removal.gap = relocate(removal.gap);
  for (const [left, right] of pairs) {
    if (!left || right || matched.has(left)) continue;
    const index = oldIndices.get(left)!;
    const old = state.live[index];
    if (step.record && old.before) state.removed.push({ block: old.before, gap: relocate(index) });
    if (!step.record && !left.cells && old.before && (!equalBlock(old.before, left) || old.movedAcross?.size)
      && pairs.some(([removed, added]) => !removed && added && added.scope === left.scope && added.kind === left.kind)) fail();
  }

  for (const [left, index] of matched) {
    const old = state.live[oldIndices.get(left)!];
    const right = newBlocks[index];
    if (!changed.has(left)) {
      if (!equalBlock(left, right) && (old.movedAcross?.size || !old.before || !equalBlock(old.before, left))) fail();
      next[index] = !equalBlock(left, right) ? { ...old, before: right } : old;
      if (!step.record && old.before?.headers && right.headers && right.kind === '表格行'
        && JSON.stringify(left.headers) !== JSON.stringify(right.headers)) {
        if (old.before.cells!.length !== right.cells!.length) fail();
        next[index] = { ...old, before: { ...old.before, headers: right.headers } };
      }
      continue;
    }
    next[index] = { ...old };
    if (equalBlock(left, right)) {
      const movedAcross = new Set(old.movedAcross);
      const leftIndex = oldIndices.get(left)!;
      for (const [other, otherIndex] of matched) {
        if (other === left || other.kind !== left.kind || other.scope !== left.scope) continue;
        const otherOldIndex = oldIndices.get(other)!;
        if ((otherOldIndex < leftIndex) === (otherIndex < index)) continue;
        const identity = state.live[otherOldIndex].identity;
        if (!movedAcross.delete(identity) && step.record) movedAcross.add(identity);
      }
      next[index].movedAcross = movedAcross;
    } else if (step.record) {
      next[index].before = old.before;
    } else if (!old.before) {
      const ignored = span(left.visibleText, right.visibleText);
      if (left.cells || ignored.start !== 0 || ignored.end !== left.visibleText.length
        || [...left.visibleText].some((char) => /[\p{L}\p{N}]/u.test(char) && ignored.replacement.includes(char))) fail();
      next[index].before = right;
    } else {
      next[index].before = mergeIgnored(old.before, left, right, fail);
    }
  }

  const mapped = new Set(matched.values());
  newBlocks.forEach((block, index) => {
    if (mapped.has(index) || !added.has(block)) return;
    const matching = state.removed.filter(({ block: old, gap }) => equalBlock(old, block) && Math.abs(gap - index) <= 1);
    if (matching.length > 1) fail();
    if (matching.length) state.removed.splice(state.removed.indexOf(matching[0]), 1);
    else if (step.record) next[index].before = undefined;
  });
  if (newBlocks.length || oldBlocks.length) state.emptyChange = undefined;
  state.live = next;
  state.hash = step.hash;
}

function effectivePrds(before: Snapshot, steps: Step[]) {
  const documents = new Map<string, DocumentState>();
  let previous = before.records;
  for (const step of steps) {
    const emptyPages = new Set<string>();
    const changes = diffPrdSnapshots(previous, step.records, (pageId, oldBlocks, newBlocks, matched, pairs) => {
      if (!oldBlocks.length && !newBlocks.length) emptyPages.add(pageId);
      const state = documents.get(pageId) ?? { live: oldBlocks.map((before, identity) => ({ identity, before })), removed: [],
        nextIdentity: oldBlocks.length, hash: step.hash };
      updateDocument(state, pageId, step, oldBlocks, newBlocks, matched, pairs);
      documents.set(pageId, state);
    });
    for (const change of changes) {
      if (!emptyPages.has(change.pageId)) continue;
      const state = documents.get(change.pageId)!;
      state.emptyChange = step.record && !state.emptyChange ? change : undefined;
    }
    previous = step.records;
  }

  const result: Change[] = [];
  for (const [pageId, state] of documents) {
    const blocks = prdGitBlocks(previous[pageId]?.content ?? '');
    const add = (change: Omit<Change, 'id' | 'pageId'>) =>
      result.push({ ...change, id: String(result.length + 1), pageId });
    const identities = new Set(state.live.map(({ identity }) => identity));
    blocks.forEach((block, index) => {
      const { before: old, movedAcross } = state.live[index];
      const moved = movedAcross && [...movedAcross].some((identity) => identities.has(identity));
      if (old && !moved && equalBlock(old, block)) return;
      add({ kind: old ? 'modify' : 'add', location: prdGitBlockLocation(block), anchor: prdGitBlockAnchor(blocks, index),
        ...(old ? { before: fragment(old) } : {}), after: fragment(block) });
    });
    for (const { block, gap } of state.removed) {
      const anchor = blocks.length ? { previous: blocks[gap - 1]?.visibleText, next: blocks[gap]?.visibleText } : { empty: true };
      if (blocks.length && !blocks.some((candidate) => (candidate.visibleText === anchor.previous || candidate.visibleText === anchor.next)
        && blocks.filter((other) => other.visibleText === candidate.visibleText).length === 1)) {
        const pairs = blocks.filter((candidate, i) => candidate.visibleText === anchor.next && blocks[i - 1]?.visibleText === anchor.previous);
        if (pairs.length !== 1) throw overlapError(pageId, state.hash);
      }
      add({ kind: 'remove', location: '页面 PRD', anchor, before: fragment(block) });
    }
    if (!blocks.length && state.emptyChange && !state.removed.length) {
      const { kind, location, anchor, after } = state.emptyChange;
      add({ kind, location, anchor, after });
    }
  }
  return result;
}

function pageSignatures(page: Page | undefined) {
  return page && { title: page.title, definition: page.definition };
}

function effectiveSource(before: Source | undefined, steps: Step[]) {
  let previous = before;
  const fileBaselines = new Map<string, File>();
  const pageBaselines = new Map<string, ReturnType<typeof pageSignatures>>();
  const pageFiles = new Map<string, Set<string>>();
  for (const { source, record } of steps) {
    const diff = diffReleaseSource(previous, source);
    for (const file of diff.files) {
      if (record && !fileBaselines.has(file)) fileBaselines.set(file, previous?.files.get(file));
      if (fileBaselines.has(file) && (equalFile(fileBaselines.get(file), source.files.get(file))
        || (!record && !!previous?.files.has(file) !== source.files.has(file)))) {
        fileBaselines.delete(file);
        for (const files of pageFiles.values()) files.delete(file);
      }
    }
    for (const { pageId } of diff.prototypeChanges) {
      const old = previous?.pages.get(pageId);
      const next = source.pages.get(pageId);
      const left = pageSignatures(old);
      const right = pageSignatures(next);
      if (record && !pageBaselines.has(pageId)) pageBaselines.set(pageId, left);
      if (!record && JSON.stringify(left) !== JSON.stringify(right) && pageBaselines.has(pageId)) {
        const base = pageBaselines.get(pageId);
        pageBaselines.set(pageId, base && left && right ? {
          title: left.title === right.title ? base.title : right.title,
          definition: left.definition === right.definition ? base.definition : right.definition,
        } : right);
      }
      if (!record && !next) pageFiles.delete(pageId);
      if (record) {
        const dependencies = new Set([...(old?.dependencies ?? []), ...(next?.dependencies ?? [])]);
        const files = pageFiles.get(pageId) ?? new Set<string>();
        for (const file of diff.files) {
          if (fileBaselines.has(file) && (dependencies.has(file)
            || !equalFile(previous?.globalFiles.get(file), source.globalFiles.get(file)))) files.add(file);
        }
        pageFiles.set(pageId, files);
      }
      if (JSON.stringify(pageBaselines.get(pageId)) === JSON.stringify(right)) pageBaselines.delete(pageId);
    }
    previous = source;
  }
  const prototypeChanges: NonNullable<PrdGitRelease['prototypeChanges']> = [];
  for (const pageId of new Set([...pageBaselines.keys(), ...pageFiles.keys()])) {
    const next = previous?.pages.get(pageId);
    const old = pageBaselines.has(pageId) ? pageBaselines.get(pageId) : pageSignatures(next);
    const title = next?.title ?? old?.title;
    if (!title) continue;
    const kind = !old ? 'add' : !next ? 'remove' : old.title !== title ? 'rename'
      : old.definition !== next.definition || pageFiles.get(pageId)?.size ? 'edit' : undefined;
    if (kind) prototypeChanges.push({ pageId, title, kind, description: kind === 'rename' ? old!.title + ' → ' + title : '' });
  }
  return { files: [...fileBaselines.keys()], prototypeChanges };
}

export function effectiveDiff(before: Snapshot, steps: Step[]) {
  const last = steps.at(-1);
  if (!last) return { changes: [], files: [], prototypeChanges: [] };
  if (steps.every(({ record }) => record)) {
    return { changes: diffPrdSnapshots(before.records, last.records), ...diffReleaseSource(before.source, last.source) };
  }
  return { changes: effectivePrds(before, steps), ...effectiveSource(before.source, steps) };
}
