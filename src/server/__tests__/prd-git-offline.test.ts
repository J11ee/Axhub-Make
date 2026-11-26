import { describe, expect, it } from 'vitest';
import type { PrdGitRelease } from '../../common/prdGit.ts';
import {
  buildPrdGitOfflineVersions, prdGitOfflineCss, renderPrdGitChangelog, renderPrdGitHistory, renderPrdGitStandaloneDocuments,
} from '../prdGitOffline.ts';

const records = {
  form: { path: 'form.md', content: '# 表单\n\n现有段落\n\n|字段|说明|\n|---|---|\n|状态|待审核|\n|日期|新增|\n' },
  'document:rules': { path: 'rules.md', content: '# 总则\n\n现行规则' },
  empty: { path: 'empty.md', content: '' },
};
const pages = [{ id: 'form', title: '表单' }, { id: 'empty', title: '空白页' }];
const release: PrdGitRelease = {
  id: 'release', previousId: null, first: false, publishedAt: '2026-11-24T00:00:00Z',
  versionName: '审批调整', prototypeName: '公文办理', commitHash: 'abc', summary: '完善表单',
  descriptions: { '3': '移除无效字段' }, pageTitles: { 'document:rules': '业务规则' },
  prototypeChanges: [
    { pageId: 'form', title: '表单', kind: 'rename', description: '编辑页改名' },
    { pageId: 'gone', title: '旧页面', kind: 'remove', description: '撤下旧页面' },
  ],
  changes: [
    { id: '1', pageId: 'form', kind: 'modify', location: '表单 / 段落 1', after: { text: '现有段落' } },
    { id: '2', pageId: 'document:rules', kind: 'add', location: '总则 / 段落 1', after: { text: '现行规则' } },
    { id: '3', pageId: 'form', kind: 'remove', location: '页面 PRD', before: { text: '无效字段' }, anchor: { previous: '现有段落' } },
    { id: '4', pageId: 'form', kind: 'remove', location: '旧位置 / 表格行 1', before: { text: '旧行' } },
    { id: '5', pageId: 'empty', kind: 'remove', location: '页面 PRD', before: { text: '废止内容' }, anchor: { empty: true } },
    { id: '6', pageId: 'form', kind: 'add', location: '表单 / 表格 1 / 表格行 2',
      after: { text: '日期 | 新增', cells: ['日期', '新增'], headers: ['字段', '说明'] } },
    { id: '7', pageId: 'document:gone', kind: 'remove', location: '页面 PRD', anchor: { empty: true } },
  ],
};

describe('PRD 发布离线记录', () => {
  it('同时提供本包提交与最新正式记录提交，支持空历史和未绑定的旧记录', () => {
    const formats = [
      (releases: PrdGitRelease[]) => renderPrdGitHistory(releases, pages, records, undefined, 'current'),
      (releases: PrdGitRelease[]) => renderPrdGitChangelog(releases, 'current'),
    ];
    for (const render of formats) {
      expect(render([release])).toContain('本包 Git 提交：current');
      expect(render([release])).toContain('最新正式记录对应提交：abc');
      expect(render([])).toContain('最新正式记录对应提交：暂无正式发布记录');
      expect(render([{ ...release, commitHash: undefined }])).toContain('最新正式记录对应提交：旧版，未绑定 Git 提交');
    }
  });

  it('本包提交不同于正式记录时不按历史序号定位重复正文', () => {
    const repeated = { ...records, form: { ...records.form, content: '# 表单\n\n现有段落\n\n现有段落\n' } };
    const current = buildPrdGitOfflineVersions([release], repeated, 'abc');
    const newer = buildPrdGitOfflineVersions([release], repeated, 'current');
    expect(current[0].pages.form).toMatchObject([{ id: '1', occurrence: 0 }]);
    expect(newer[0].pages.form).toBeUndefined();
  });

  it('旧版变更可跳转到只有 Markdown 样式改变的正文', () => {
    const newer = { ...release, id: 'newer', previousId: release.id, changes: [] };
    const reformatted = { ...records, form: { ...records.form, content: '# **表单**\n\n**现有**段落\n\n|字段|**说明**|\n|---|---|\n|日期|_新增_|\n' } };
    const versions = buildPrdGitOfflineVersions([release, newer], reformatted);
    expect(versions[0].pages.form).toMatchObject([{
      id: '1', selector: 'p', contents: ['<strong>现有</strong>段落'],
    }, {
      id: '6', selector: 'tbody tr', contents: ['日期', '<em>新增</em>'],
    }]);
  });

  it('按页展示原型和页面 PRD，并单独列出自由需求', () => {
    const parts = ['变更明细', '表单', '原型页面', '页面需求 PRD', '业务规则', '自由需求 PRD'];
    for (const output of [renderPrdGitHistory([release], pages, records), renderPrdGitChangelog([release])]) {
      let position = 0;
      for (const part of parts) {
        const next = output.indexOf(part, position);
        expect(next, part).toBeGreaterThanOrEqual(position);
        position = next + part.length;
      }
    }
    const history = renderPrdGitHistory([release], pages, records);
    expect(history).toContain('href="./index.html#page=form"');
    expect(history).toContain('页面已删除');
    expect(history).not.toContain('href="./index.html#page=gone"');
    expect(history).toContain('<h4>表单<a class="prd-git-icon-link" href="./index.html#page=form"');
    expect(history).not.toContain('>跳转到当前 PRD</a>');
    expect(history.indexOf('页面定位信息')).toBeGreaterThan(history.lastIndexOf('展开原文与定位'));
    expect(history.match(/class="prd-git-locations"/gu)).toHaveLength(1);
    expect(history).toContain('</section><div class="prd-git-release-footer">');
  });

  it('为正文和删除标记生成可匹配的离线定位，旧删除保留原文', () => {
    const versions = buildPrdGitOfflineVersions([release], records);
    expect(versions[0].pages.form).toMatchObject([{ id: '1', selector: 'p' }, { id: '6', selector: 'tbody tr' }]);
    expect(versions[0].removals).toMatchObject({
      form: [{ id: '3', anchor: { after: true, block: { selector: 'p' } }, text: '移除无效字段' }],
      empty: [{ id: '5', anchor: { empty: true } }],
    });
    const standalone = renderPrdGitStandaloneDocuments([release], pages, records, versions);
    expect(standalone).toContain('id="prd-change-1-1">现有段落</pre><div data-prd-git-removal id="prd-change-1-3">已删除 · 移除无效字段');
    expect(standalone).toContain('id="prd-change-1-5">已删除 · 废止内容');
    expect(standalone).toContain('<tr data-prd-git-row="add" id="prd-change-1-6">');
    expect(standalone).toContain('data-prd-git-unlocated id="prd-change-1-4">本包当前 PRD 中无法定位到具体内容');
    expect(standalone).not.toContain('id="prd-change-1-7"');
    const history = renderPrdGitHistory([release], pages, records, versions);
    expect(history).toContain('href="./changes.html#prd-change-1-3"');
    expect(history).toMatch(/<summary>展开原文与定位<\/summary><div class="prd-git-original-location"><pre>页面 PRD<\/pre><a [^>]+href="\.\/changes\.html#prd-change-1-3"/u);
    expect(history).toContain('<pre>旧行</pre>');
    expect(history).toContain('href="./changes.html#prd-change-1-4"');
    expect(history).not.toContain('href="./changes.html#prd-change-1-7"');
  });

  it('把同页七项原文变更按业务事项归并为两组并保留逐项定位', () => {
    const descriptions = [
      '业务事项甲：保留表单基础内容',
      '业务事项乙：清理旧字段并新增日期字段',
    ];
    const groupedRelease: PrdGitRelease = {
      ...release,
      changes: release.changes.map((change) => ({ ...change, pageId: 'form' })),
      prdTopics: [
        { description: descriptions[0], changeIds: ['1', '2'] },
        { description: descriptions[1], changeIds: ['3', '4', '5', '6', '7'] },
      ],
    };
    const history = renderPrdGitHistory([groupedRelease], pages, records);
    const markdown = renderPrdGitChangelog([groupedRelease]);

    expect(history.match(/<article\b/gu)).toHaveLength(2);
    expect(history.match(/<summary>展开原文与定位<\/summary>/gu)).toHaveLength(2);
    expect(history.match(/data-prd-git-change=/gu)).toHaveLength(7);
    expect(history.match(/class="prd-git-original-fragment"/gu)).toHaveLength(6);
    for (const id of ['1', '2', '3', '4', '5', '6', '7']) {
      expect(history).toContain('data-prd-git-change="' + id + '"');
      expect(history).toContain('href="./changes.html#prd-change-1-' + id + '"');
    }
    for (const original of ['现有段落', '现行规则', '无效字段', '旧行', '废止内容', '日期', '新增']) {
      expect(history).toContain(original);
    }
    expect(history).toContain('<div class="prd-git-original-fragment">第 1 版原文<pre>现有段落</pre></div>');
    expect(history).toContain('<div class="prd-git-original-fragment">变更前原文<pre>无效字段</pre></div>');
    expect(history).toContain('<div class="prd-git-original-fragment">第 1 版原文<div class="prd-git-table"><table>');
    for (const description of descriptions) {
      expect(history.split(description)).toHaveLength(2);
      expect(markdown.split(description)).toHaveLength(2);
    }
    expect(markdown.split(/\r?\n/u).filter((line) => descriptions.some((description) => line === '- ' + description)))
      .toHaveLength(2);
    expect(renderPrdGitHistory([release], pages, records).match(/<article\b/gu)).toHaveLength(7);
  });

  it('版本摘要只展示短时间和简短摘要，最新记录排在前面', () => {
    const older = { ...release, id: 'older', previousId: null, publishedAt: '2025-12-31T15:59:59Z', summary: '上一期' };
    const current = { ...release, id: 'current', previousId: older.id, publishedAt: '2026-11-24T00:00:00Z', summary: '本期变更' };
    const history = renderPrdGitHistory([older, current], pages, records);
    expect(history.indexOf('data-prd-git-release="2"')).toBeLessThan(history.indexOf('data-prd-git-release="1"'));
    const summary = history.match(/<details data-prd-git-release="2"><summary>(.*?)<\/summary>/su)?.[1] ?? '';
    expect(summary).toContain('11月24日 08:00:00');
    expect(summary).toContain('本期变更');
    expect(summary).not.toContain('abc');
    expect(summary).not.toContain('审批调整');
    expect(summary).not.toContain('变更统计');
  });

  it('HTML 和 Markdown 在跨年时分别按年份分组，单年不显示年份标题', () => {
    const older = { ...release, id: 'older', previousId: null, publishedAt: '2025-12-31T15:59:59Z', summary: '上一期' };
    const current = { ...release, id: 'current', previousId: older.id, publishedAt: '2026-01-01T00:30:45Z', summary: '本期变更' };
    const history = renderPrdGitHistory([older, current], pages, records);
    const markdown = renderPrdGitChangelog([older, current]);
    expect(history).toContain('<section data-prd-git-year="2026"><h3>2026年</h3>');
    expect(history).toContain('<section data-prd-git-year="2025"><h3>2025年</h3>');
    expect(markdown).toContain('## 2026年');
    expect(markdown).toContain('## 2025年');
    expect(renderPrdGitHistory([current], pages, records)).not.toContain('2026年');
    expect(renderPrdGitChangelog([current])).not.toContain('## 2026年');
  });

  it('保留长摘要自然段与段内换行，自由 PRD 与页面明细平级且技术信息默认收起', () => {
    const withHistorySummary: PrdGitRelease = {
      ...release,
      historySummary: '第一段第一行\n第一段第二行\n\n第二段',
    };
    const history = renderPrdGitHistory([withHistorySummary], pages, records);
    const markdown = renderPrdGitChangelog([withHistorySummary]);
    const pageAt = history.indexOf('<section data-prd-git-page="form">');
    const freeAt = history.indexOf('<section class="prd-git-free-prd" data-prd-git-page="document:rules">');
    expect(history).toContain('<h3 class="prd-git-section-title">历史记录</h3>');
    expect(history).toContain('<p>第一段第一行\n第一段第二行</p><p>第二段</p>');
    expect(markdown).toContain('#### 历史记录\n\n第一段第一行\n第一段第二行\n\n第二段');
    expect(pageAt).toBeGreaterThanOrEqual(0);
    expect(freeAt).toBeGreaterThan(pageAt);
    expect(history).not.toContain('<h4>自由需求</h4>');
    expect(history).toContain('<details class="prd-git-technical"><summary>技术信息</summary>');
    expect(history).toContain('Git 提交：abc');
    expect(markdown).toContain('<details><summary>技术信息</summary>');
    expect(prdGitOfflineCss).toContain('left: var(--prd-git-left');
    expect(prdGitOfflineCss).toContain('[data-prd-git-drawer][data-prd-git-detail] details[data-prd-git-release]:not([open]) { display: none; }');
    expect(prdGitOfflineCss).toContain('[data-prd-git-kind="add"]');
    expect(prdGitOfflineCss).toContain('[data-prd-git-kind="remove"]');
  });

  it('changes.html 的正文无运行时脚本也能直接阅读和定位 PRD', () => {
    const standalone = renderPrdGitStandaloneDocuments([release], pages, records);
    const history = renderPrdGitHistory([release], pages, records);
    expect(standalone).toContain('data-prd-git-current-document');
    expect(history).toContain('<details data-prd-git-release="1">');
    expect(history).toContain('href="./changes.html#current-prd-1-document%3Arules"');
    expect(history).toContain('data-prd-git-history-list');
  });
});
