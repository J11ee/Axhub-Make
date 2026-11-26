import { describe, expect, it } from 'vitest';
import { diffPrdSnapshots } from '../prdGitDiff.ts';

const page = (content: string) => ({ form: { path: 'form.md', content } });
const diff = (before: string, after: string) => diffPrdSnapshots(page(before), page(after));

describe('PRD visible text changes', () => {
  it('ignores heading, inline, list and wrap formatting', () => {
    expect(diff(
      '# 提交要求\n\n请**仔细**阅读\n以下条款。\n\n* [帮助](old) 和 `状态`',
      '## **提交要求**\n\n请仔细阅读以下条款。\n\n- [帮助](new) 和 状态',
    )).toEqual([]);
  });

  it('ignores split and merged paragraphs alongside a real edit', () => {
    const before = '# 表单\n\n填写名称。选择部门。\n\n审批通过后生效。\n\n最多 10 项。';
    const after = '# 表单\n\n填写名称。\n\n选择部门。\n\n审批通过后生效。\n\n最多 12 项。';
    expect(diff(before, after)).toMatchObject([{ kind: 'modify', after: { text: '最多 12 项。' } }]);
    expect(diff(after, before)).toMatchObject([{ kind: 'modify', after: { text: '最多 10 项。' } }]);
  });

  it('does not mark the unchanged part of a split paragraph', () => {
    expect(diff('填写名称。选择部门。', '填写名称。\n\n选择多个部门。')).toMatchObject([
      { kind: 'modify', after: { text: '选择多个部门。' }, anchor: { previous: '填写名称。' } },
    ]);
  });

  it('ignores a reformatted table and preserves field, number and punctuation edits', () => {
    const before = '| 默认值 | 字段 |\n| --- | --- |\n| **10** | 金额 |\n| [待审](old) | 状态 |';
    const after = '| 默认值 | **字段** |\n| :--- | ---: |\n| 10 | 金额 |\n| 待审 | 状态 |';
    expect(diff(before, after)).toEqual([]);
    expect(diff(before, after.replace('10 | 金额', '11！ | 金额'))).toMatchObject([
      { kind: 'modify', before: { cells: ['**10**', '金额'] }, after: { cells: ['11！', '金额'] } },
    ]);
    expect(diff(before, after.replace('10 | 金额', '10 | 预算'))).toMatchObject([
      { kind: 'remove' }, { kind: 'add', after: { cells: ['10', '预算'] } },
    ]);
  });

  it('stores only current neighbor context for removals, including a cleared document', () => {
    const changes = diff('## 开头\n\n## 旧标题\n\n私密内容\n\n## 结尾', '## 开头\n\n## 结尾');
    expect(changes).toEqual([
      { id: '1', pageId: 'form', kind: 'remove', location: '页面 PRD', anchor: { previous: '开头', next: '结尾' } },
      { id: '2', pageId: 'form', kind: 'remove', location: '页面 PRD', anchor: { previous: '开头', next: '结尾' } },
    ]);
    expect(diff('全部移除。', '')).toEqual([
      { id: '1', pageId: 'form', kind: 'remove', location: '页面 PRD', anchor: { empty: true } },
    ]);
  });

  it('preserves the position of a repeated paragraph removed before an unchanged suffix', () => {
    expect(diff('重复内容\n\n过渡\n\n重复内容', '过渡\n\n重复内容')).toEqual([
      { id: '1', pageId: 'form', kind: 'remove', location: '页面 PRD', anchor: { next: '过渡' } },
    ]);
    expect(diff('过渡\n\n重复内容', '重复内容\n\n过渡\n\n重复内容')).toMatchObject([
      { kind: 'add', after: { text: '重复内容' }, anchor: { next: '过渡' } },
    ]);
  });
});
