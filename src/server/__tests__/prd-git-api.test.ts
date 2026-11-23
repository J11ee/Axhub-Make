import fs from 'node:fs';
import path from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PRD_GIT_API, type PrdGitDraft, type PrdGitLedger, type PrdGitPage } from '../../common/prdGit.ts';
import { buildExportHtmlStaticFiles } from '../exportHtmlArchive.ts';
import { diffPrdSnapshots } from '../prdGitDiff.ts';
import { cleanupProjectApiTestRoots, createTempRoot, registerProject, scopeProjectApiUrl, startTestServer, writeJson, writeProjectMetadata } from './projects-api.helpers.ts';

const table = (...rows: string[]) => '# 表单字段\n\n| 字段 | 规则 |\n| --- | --- |\n' + rows.join('\n') + '\n';

afterEach(() => {
  vi.unstubAllEnvs();
  cleanupProjectApiTestRoots();
});

describe('page PRD release Git', () => {
  it('keeps stable table rows on insert and compares unique field keys', () => {
    const page = (content: string) => ({ form: { path: 'form.md', content } });
    const original = page(table('| X | Required |', '| Y | Optional |'));
    const inserted = page(table('| A | New |', '| X | Required |', '| Y | Optional |'));
    expect(diffPrdSnapshots(original, inserted)).toMatchObject([{ kind: 'add', after: { cells: ['A', 'New'] } }]);
    expect(diffPrdSnapshots(inserted, original)).toMatchObject([{ kind: 'remove', before: { cells: ['A', 'New'] } }]);
    expect(diffPrdSnapshots(original, page(table('| X | Optional |', '| Y | Optional |'))))
      .toMatchObject([{ kind: 'modify', before: { cells: ['X', 'Required'] }, after: { cells: ['X', 'Optional'] } }]);
    expect(diffPrdSnapshots(page('# Guide\n\n- Parent\n  - Kept\n'), page('# Guide\n\n- Parent\n  - New\n  - Kept\n')))
      .toMatchObject([{ kind: 'add', after: { text: 'New' } }]);
  });

  it('publishes an independent baseline, added and removed rows, and downloads the real ZIP', async () => {
    const root = createTempRoot('axhub-prd-git-');
    writeProjectMetadata(root, {
      resources: { prototypes: [{ id: 'home', name: 'home', title: 'Home', clientUrl: 'http://localhost:3000/home', filePath: 'src/prototypes/home/index.tsx' }] },
      resourceWriteTargets: { prototypes: { type: 'project-relative-path', path: 'src/prototypes' } },
    });
    const prototype = path.join(root, 'src/prototypes/home');
    const entry = path.join(prototype, 'index.tsx');
    const doc = path.join(prototype, 'form.md');
    const manifest = path.join(prototype, '.prd-git/home/git.json');
    const original = table('| X | Required |');
    const withA = table('| A | Added |', '| X | Required |');
    let pages: PrdGitPage[] = [{ id: 'form', title: '审批流管理' }];
    writeJson(path.join(prototype, '.page-prds.json'), { form: 'src/prototypes/home/form.md' });
    writeJson(path.join(prototype, '.prd-git/copied/git.json'), { prototypeId: 'copied', private: 'copied data' });
    fs.writeFileSync(entry, 'export default function Home() { return "Home"; }');
    fs.writeFileSync(doc, original);

    const server = await startTestServer(root);
    try {
      await registerProject(server.origin, root, path.basename(root));
      const makeUrl = (action: string, id = '', includeSource = true) => scopeProjectApiUrl(root,
        server.origin + PRD_GIT_API + '?' + new URLSearchParams({ action, path: 'prototypes/home', id, includeSource: includeSource ? '1' : '0' }));
      const prepare = async (includeSource = true): Promise<PrdGitDraft> => {
        const response = await fetch(makeUrl('prepare', '', includeSource), { method: 'POST' });
        const data = await response.json();
        expect(response.status, JSON.stringify(data)).toBe(200);
        return data;
      };
      const publish = (draft: PrdGitDraft, summary: string, includeSource = true) => fetch(makeUrl('publish', draft.id, includeSource), {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: draft.id, summary, pages }),
      });
      const expectPublish = async (draft: PrdGitDraft, summary: string, includeSource = true) => {
        const response = await publish(draft, summary, includeSource);
        const data = await response.json();
        expect(response.status, JSON.stringify(data)).toBe(200);
        expect(data.id).toBe(draft.id);
      };
      const readLedger = (): PrdGitLedger => JSON.parse(fs.readFileSync(manifest, 'utf8'));
      const download = async (id: string) => {
        const response = await fetch(makeUrl('download', id));
        expect(response.status).toBe(200);
        return unzipSync(new Uint8Array(await response.arrayBuffer()));
      };

      vi.stubEnv('AXHUB_MAKE_PRD_GIT', '');
      expect(await (await fetch(makeUrl('availability'))).json()).toEqual({ enabled: false });
      expect((await fetch(makeUrl('history'))).status).toBe(404);
      const normal = await fetch(scopeProjectApiUrl(root, server.origin + '/api/export-html?path=prototypes/home&includeSource=1'));
      expect(normal.status, normal.ok ? '' : await normal.text()).toBe(200);
      expect(Object.keys(unzipSync(new Uint8Array(await normal.arrayBuffer()))).some((file) => file.includes('.prd-git'))).toBe(false);
      vi.stubEnv('AXHUB_MAKE_PRD_GIT', '1');

      const first = await prepare();
      expect(first.first).toBe(true);
      expect(first.releases).toEqual([]);
      const history = await (await fetch(makeUrl('history'))).json();
      expect(history.currentPrds.form).toEqual({ path: 'src/prototypes/home/form.md', missing: false });
      expect(first.currentPrds).toEqual(history.currentPrds);
      expect(first.prompt).toContain('git log');
      expect(first.prompt).toContain(doc);
      expect(fs.existsSync(manifest)).toBe(false);
      const firstSummary = path.join(path.dirname(manifest), 'drafts', first.id, 'summary.json');
      writeJson(firstSummary, { id: first.id, summary: 'Agent 草稿', descriptions: { unknown: '不可修改索引' } });
      expect(await (await fetch(makeUrl('refresh', first.id))).json()).toHaveProperty('agentError');
      writeJson(firstSummary, { id: first.id, summary: 'Agent 草稿', descriptions: {} });
      expect(await (await fetch(makeUrl('refresh', first.id))).json()).toMatchObject({ agentSummary: { summary: 'Agent 草稿' } });

      fs.writeFileSync(entry, 'export default function (');
      expect((await publish(first, '首次发布')).status).toBe(500);
      expect(fs.existsSync(manifest)).toBe(false);
      fs.writeFileSync(entry, 'export default function Home() { return "Home"; }');
      await expectPublish(first, '手调后的首发摘要');
      await expectPublish(first, '重复提交应忽略此文本');
      expect(readLedger().releases).toMatchObject([{ first: true, summary: '手调后的首发摘要' }]);

      fs.writeFileSync(doc, withA);
      const added = await prepare();
      expect(added.changes).toMatchObject([{ kind: 'add', after: { cells: ['A', 'Added'] } }]);
      fs.writeFileSync(doc, original);
      expect((await publish(added, '过期摘要')).status).toBe(409);
      fs.writeFileSync(doc, withA);
      await expectPublish(added, '新增 A');
      pages = [{ id: 'form', title: '审批配置' }];
      fs.writeFileSync(doc, original);
      const removed = await prepare();
      expect(removed.changes).toMatchObject([{ kind: 'remove', before: { cells: ['A', 'Added'] } }]);
      await expectPublish(removed, '移除 A');

      const ledger = readLedger();
      expect(ledger.releases.map(({ previousId }) => previousId)).toEqual([null, first.id, added.id]);
      expect(ledger.releases.map(({ pageTitles }) => pageTitles?.form)).toEqual(['审批流管理', '审批流管理', '审批配置']);
      const zip = await download(removed.id);
      expect(JSON.parse(strFromU8(zip['source/.prd-git/home/git.json']))).toEqual(ledger);
      expect(strFromU8(zip['source/form.md'])).toBe(original);
      expect(strFromU8(zip['index.html'])).toContain('window.__AXHUB_PRD_GIT__');
      const html = strFromU8(zip['changes.html']);
      expect(html).toMatch(/<summary><strong>第 3 版 · 1 个页面<\/strong>.*移除 A.*审批配置 · 移除 1 项/);
      expect(html).toContain('审批流管理 · 新增 1 项');
      expect(html).toContain('首次发布基线');
      expect(html).toContain('「A」');
      expect(html).toContain('第 2 版原文');
      expect(html).toContain('<td>A</td>');
      expect(html).toContain('href="./index.html#page=form"');
      expect(html).toContain('href="./changes.html#current-prd-form"');
      expect(Object.keys(zip).filter((file) => file.includes('.prd-git')))
        .toEqual(['source/.prd-git/home/git.json']);
      expect(strFromU8((await download(removed.id))['changes.html'])).toBe(strFromU8(zip['changes.html']));

      // Old JSON can resolve a missing snapshot via the current title without changing history.
      const legacy = structuredClone(ledger);
      delete legacy.releases[1].pageTitles;
      writeJson(manifest, legacy);
      const unchanged = await prepare(false);
      expect(unchanged.changes).toEqual([]);
      await expectPublish(unchanged, '', false);
      expect(readLedger()).toEqual(legacy);
      const portable = await download(unchanged.id);
      expect(JSON.parse(strFromU8(portable['prd-git.json']))).toHaveLength(3);
      expect(Object.keys(portable).some((file) => file.startsWith('source/'))).toBe(false);
      expect(strFromU8(portable['changes.html'])).toContain('审批配置 · 新增 1 项');

      pages = [];
      await expectPublish(unchanged, '', false);
      const pageRemoved = strFromU8((await download(unchanged.id))['changes.html']);
      expect(pageRemoved).toContain('本包中已无此页面');
      expect(pageRemoved).toContain('本包中无可打开的当前 PRD');
      expect(pageRemoved).toContain('审批配置 · 移除 1 项');
      expect(pageRemoved).toContain('form · 新增 1 项');
      expect(pageRemoved).toContain('<td>A</td>');
      expect(pageRemoved).not.toContain('href="./index.html#page=form"');

      // An external edit during packaging must not overwrite the confirmed PRD in either rendition.
      fs.writeFileSync(doc, 'DISK EDIT AFTER CONFIRM');
      const frozen = await buildExportHtmlStaticFiles({
        projectRoot: root, sourceFile: entry, entryName: 'home', displayName: 'Home',
        group: 'prototypes', includeSource: true,
        prdGit: { ledger, records: ledger.baseline, targetPath: 'prototypes/home' },
      });
      const frozenFile = (filePath: string) => frozen.find((file) => file.path === filePath)?.body.toString();
      expect(frozenFile('source/form.md')).toBe(original);
      expect(frozenFile('index.js')).toContain('Required');
      expect(frozenFile('index.js')).not.toContain('DISK EDIT AFTER CONFIRM');
      fs.unlinkSync(doc);
      expect((await fetch(makeUrl('prepare'), { method: 'POST' })).status).toBe(400);
      expect(readLedger().releases).toHaveLength(3);
    } finally {
      await server.close();
    }
  }, 30000);
});
