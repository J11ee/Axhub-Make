import { describe, expect, it } from 'vitest';
import type { PagePrdRecords } from '../../common/pagePrdRecords.ts';
import { effectiveDiff } from '../prdGitEffective.ts';
import type { readReleaseSource } from '../prdGitSource.ts';
import { PrdGitError } from '../prdGitWorkspace.ts';

type Source = Awaited<ReturnType<typeof readReleaseSource>>;
const records = (content: string): PagePrdRecords => ({ page: { path: 'page.md', content } });

function source(a = 'A', b = 'B', title = 'Alpha'): Source {
  return {
    files: new Map([['a.ts', a], ['b.ts', b]]),
    pages: new Map([
      ['a', { id: 'a', title, definition: '', dependencies: new Set(['a.ts']) }],
      ['b', { id: 'b', title: 'Beta', definition: '', dependencies: new Set(['b.ts']) }],
    ]),
    globalFiles: new Map(),
  };
}

function step(hash: string, record: boolean, content: string, snapshot = source()) {
  return { hash, record, records: records(content), source: snapshot };
}

describe('effective Git release differences', () => {
  it('uses ignored content as the old value and anchors selected content against the final PRD', () => {
    const result = effectiveDiff({ records: records('First\n\nOld\n\nLast') }, [
      step('ignored-1', false, 'First\n\nIntermediate\n\nLast'),
      step('recorded', true, 'First\n\nSelected\n\nLast'),
      step('ignored-2', false, 'Intro\n\nFirst\n\nSelected\n\nFinal'),
    ]);
    expect(result.changes).toEqual([{
      id: '1', pageId: 'page', kind: 'modify', location: '段落 3',
      before: { text: 'Intermediate' }, after: { text: 'Selected' },
      anchor: { previous: 'First', next: 'Final' },
    }]);
  });

  it('retains only selected cells in a named field row and cancels a selected cell restored later', () => {
    const table = (left: string, right: string) => '| 字段 | 值 | 附注 |\n| --- | --- | --- |\n| A | ' + left + ' | ' + right + ' |';
    const before = { records: records(table('A0', 'B0')) };
    const result = effectiveDiff(before, [
      step('recorded', true, table('A1', 'B0')),
      step('ignored', false, table('A1', 'B1')),
    ]);
    expect(result.changes).toMatchObject([{
      kind: 'modify', location: '表格 1 / 表格行 1',
      before: { cells: ['A', 'A0', 'B1'] }, after: { cells: ['A', 'A1', 'B1'] },
    }]);
    expect(effectiveDiff(before, [
      step('recorded', true, table('A1', 'B0')),
      step('ignored', false, table('A0', 'B1')),
    ]).changes).toEqual([]);
  });

  it('drops a completely overwritten paragraph and rejects a partial crossing', () => {
    const before = { records: records('保留甲乙丙文本') };
    const recorded = step('recorded', true, '保留丁戊己文本');
    expect(effectiveDiff(before, [recorded, step('ignored', false, '保留庚辛壬文本')]).changes).toEqual([]);
    const crossed = () => effectiveDiff(before, [recorded, step('ignored', false, '保留丁庚庚修改')]);
    expect(crossed).toThrow(PrdGitError);
    expect(crossed).toThrow(/page.*ignored/u);
  });

  it('preserves disjoint edits in a plain paragraph and cancels a restored removal', () => {
    const result = effectiveDiff({ records: records('字段甲，末尾零。\n\nRemoved\n\nSurvivor') }, [
      step('recorded', true, '字段乙，末尾零。\n\nSurvivor'),
      step('ignored', false, '字段乙，末尾一。\n\nRemoved\n\nSurvivor'),
    ]);
    expect(result.changes).toMatchObject([{ kind: 'modify', before: { text: '字段甲，末尾一。' }, after: { text: '字段乙，末尾一。' } }]);
  });

  it('tracks a removed fragment against its final surviving neighbours', () => {
    const result = effectiveDiff({ records: records('First\n\nDrop\n\nLast') }, [
      step('recorded', true, 'First\n\nLast'),
      step('ignored', false, 'First\n\nMiddle\n\nFinal'),
    ]);
    expect(result.changes).toMatchObject([{
      kind: 'remove', before: { text: 'Drop' }, anchor: { previous: 'First', next: 'Middle' },
    }]);
  });

  it('cancels restored ordering and retains another selected ordering change', () => {
    const list = (rows: string) => rows.split('').map((row) => '- ' + row).join('\n');
    const before = { records: records(list('ABC')) };
    const first = step('recorded-1', true, list('BAC'));
    const ignored = step('ignored', false, list('BAC') + '\n\nIgnored');
    expect(effectiveDiff(before, [first, ignored, step('recorded-2', true, list('ABC') + '\n\nIgnored')]).changes).toEqual([]);
    expect(effectiveDiff(before, [first, ignored, step('recorded-2', true, list('CBA') + '\n\nIgnored')]).changes)
      .toMatchObject([{ after: { text: 'C' } }, { after: { text: 'B' } }, { after: { text: 'A' } }]);
  });

  it('keeps files and pages attributed to selected changes and drops exact file reversals', () => {
    const before = { records: {}, source: source() };
    const selected = step('recorded', true, '', source('A1', 'B'));
    selected.records = {};
    const ignored = step('ignored', false, '', source('A1', 'B1', 'Ignored title'));
    ignored.records = {};
    expect(effectiveDiff(before, [selected, ignored])).toEqual({
      changes: [], files: ['a.ts'], prototypeChanges: [{ pageId: 'a', title: 'Ignored title', kind: 'edit', description: '' }],
    });
    expect(effectiveDiff(before, [selected, { ...ignored, source: source('A', 'B1') }])).toEqual({
      changes: [], files: [], prototypeChanges: [],
    });
  });
});
