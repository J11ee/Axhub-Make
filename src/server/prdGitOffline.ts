import { marked, type Tokens } from 'marked';
import {
  FREE_PRD_PREFIX, groupPrdGitTopics, prdGitChangePreview, prdGitChangeTitle, prdGitPageTitles, prdGitReleaseInfo,
  type PrdFragment, type PrdGitChange, type PrdGitOfflineMark, type PrdGitOfflineRemoval, type PrdGitOfflineVersion, type PrdGitPage, type PrdGitRelease,
} from '../common/prdGit.ts';
import type { PagePrdRecords } from '../common/pagePrdRecords.ts';
import { prdGitBlockLocation, prdGitBlocks, prdGitFragmentVisibleSignature } from './prdGitDiff.ts';

const escape = (value: string) => value.replace(/[&<>"']/gu, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]!);

export const prdGitOfflineCss = `
[data-prd-git-panel] { box-sizing: border-box; color: #182534; background: #fff; font: 14px/1.5 system-ui, sans-serif; }
[data-prd-git-panel] [hidden] { display: none !important; }
[data-prd-git-drawer] { position: fixed; inset-block: 0; left: var(--prd-git-left, 0px); right: auto; width: min(520px, calc(100vw - var(--prd-git-left, 0px))); z-index: 2147483646; overflow: auto; padding: 0; border-inline-end: 1px solid #e3e8ef; background: #fff; box-shadow: 8px 0 28px #14233a1f; pointer-events: auto; }
[data-prd-git-drawer] .prd-git-header { position: sticky; top: 0; z-index: 2; display: flex; align-items: center; gap: 8px; padding: 12px 16px; border-block-end: 1px solid #e3e8ef; background: #fff; }
[data-prd-git-drawer] .prd-git-header h2 { flex: 1; margin: 0; font-size: 16px; }
[data-prd-git-drawer] .prd-git-header button, [data-prd-git-panel] .prd-git-icon-link { display: inline-grid; place-items: center; min-width: 28px; min-height: 28px; padding: 0; border: 0; border-radius: 6px; color: #465a72; background: transparent; vertical-align: middle; }
[data-prd-git-drawer] .prd-git-header button:hover, [data-prd-git-panel] .prd-git-icon-link:hover, [data-prd-git-drawer] .prd-git-header [data-prd-git-marks][aria-pressed="true"] { color: #18578b; background: #e4f2ff; }
[data-prd-git-drawer] .prd-git-header [data-prd-git-marks] { display: inline-flex; align-items: center; gap: 5px; min-height: 28px; padding: 0 10px; border: 1px solid #ccd6e2; border-radius: 999px; background: #f8fafc; font: 600 12px/1.2 system-ui, sans-serif; white-space: nowrap; }
[data-prd-git-drawer] .prd-git-header [data-prd-git-marks][aria-pressed="true"] { border-color: #b7d7f6; background: #e4f2ff; }
[data-prd-git-marks][aria-pressed="true"] [data-prd-git-marks-off] { display: none; }
[data-prd-git-drawer] > [data-prd-git-content] { padding: 12px 16px 24px; }
[data-prd-git-panel] summary, [data-prd-git-open], [data-prd-git-panel] button { cursor: pointer; }
[data-prd-git-panel] details { margin-block: 10px; border: 1px solid #e2e7ee; border-radius: 10px; padding: 10px 12px; background: #fff; }
[data-prd-git-panel] details[data-prd-git-release] { padding: 0; }
[data-prd-git-panel] details[data-prd-git-release] > summary { position: relative; display: grid; gap: 6px; padding: 14px 42px 14px 14px; list-style: none; }
[data-prd-git-panel] details[data-prd-git-release] > summary::-webkit-details-marker { display: none; }
[data-prd-git-panel] details[data-prd-git-release] > summary::before { content: '›'; position: absolute; right: 12px; top: 12px; color: #718096; font-size: 20px; line-height: 1; }
[data-prd-git-panel] details[data-prd-git-release][open] > summary::before { content: '⌄'; }
[data-prd-git-panel] .prd-git-summary { display: block; margin: 0; color: #26354a; white-space: pre-wrap; overflow-wrap: anywhere; }
[data-prd-git-panel] .prd-git-release-body { padding: 0 14px 14px; }
[data-prd-git-panel] [data-prd-git-year] > h3 { margin: 22px 2px 8px; color: #65748a; font-size: 12px; font-weight: 650; letter-spacing: .06em; }
[data-prd-git-panel] [data-prd-git-year]:first-child > h3 { margin-top: 4px; }
[data-prd-git-drawer][data-prd-git-detail] [data-prd-git-year]:not(:has(> details[data-prd-git-release][open])) { display: none; }
[data-prd-git-drawer][data-prd-git-detail] [data-prd-git-year] > h3 { display: none; }
[data-prd-git-drawer] [data-prd-git-history-list] > .prd-git-technical { display: none; }
[data-prd-git-drawer][data-prd-git-detail] [data-prd-git-year] { margin-inline-start: 0; padding-inline-start: 0; border-inline-start: 0; }
[data-prd-git-drawer][data-prd-git-detail] details[data-prd-git-release]:not([open]) { display: none; }
[data-prd-git-drawer][data-prd-git-detail] details[data-prd-git-release][open] > summary { display: none; }
[data-prd-git-drawer][data-prd-git-detail] details[data-prd-git-release][open]::before { display: none; }
[data-prd-git-drawer][data-prd-git-detail] details[data-prd-git-release][open] { margin: 0; border: 0; background: transparent; }
[data-prd-git-drawer][data-prd-git-detail] .prd-git-release-body { padding: 0; }
[data-prd-git-drawer][data-prd-git-detail] { background: #f5f7fa; }
[data-prd-git-panel] .prd-git-release-time { color: #6b7788; font-variant-numeric: tabular-nums; font-size: 12px; }
[data-prd-git-panel] [data-prd-git-year] { position: relative; margin-inline-start: 5px; padding-inline-start: 18px; border-inline-start: 1px solid #dde4ed; }
[data-prd-git-panel] details[data-prd-git-release] { position: relative; }
[data-prd-git-panel] details[data-prd-git-release]::before { content: ''; position: absolute; left: -24px; top: 17px; width: 9px; height: 9px; border: 2px solid #9eafc2; border-radius: 50%; background: #fff; }
[data-prd-git-panel] .prd-git-history-summary { white-space: pre-wrap; overflow-wrap: anywhere; }
[data-prd-git-panel] .prd-git-history-summary p { margin: 0 0 10px; font: inherit; font-weight: inherit; }
[data-prd-git-panel] .prd-git-history-summary p:last-child { margin-bottom: 0; }
[data-prd-git-panel] .prd-git-technical { color: #59677a; background: #f8fafc; }
[data-prd-git-panel] .prd-git-technical > summary { font-size: 12px; color: #65748a; }
[data-prd-git-panel] .prd-git-technical p { margin: 6px 0; overflow-wrap: anywhere; }
[data-prd-git-panel] .prd-git-release-body > .prd-git-section { margin: 0 0 12px; padding: 14px 16px; background: #fff; border: 1px solid #e2e7ee; border-radius: 12px; }
[data-prd-git-panel] .prd-git-section-title { margin: 0 0 12px; padding-block-end: 8px; border-block-end: 1px solid #e2e7ee; font: 700 15px/1.4 system-ui, sans-serif; }
[data-prd-git-panel] .prd-git-version-title { margin: 0; font: 700 17px/1.4 system-ui, sans-serif; overflow-wrap: anywhere; }
[data-prd-git-panel] [data-prd-git-page] { padding-inline-start: 10px; border-inline-start: 2px solid #dce5ef; }
[data-prd-git-panel] [data-prd-git-page] + [data-prd-git-page] { margin-block-start: 16px; padding-block-start: 12px; border-block-start: 1px solid #e2e7ee; }
[data-prd-git-panel] [data-prd-git-page] > h4 { display: flex; align-items: center; gap: 4px; margin: 0; font-size: 14px; font-weight: 600; }
[data-prd-git-panel] [data-prd-git-page] > h5 { margin: 6px 0; font-size: 12px; font-weight: 600; color: #566579; }
[data-prd-git-panel] .prd-git-original-location { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 4px 12px; margin-block: 8px; color: #566579; }
[data-prd-git-panel] .prd-git-location-link { color: #18578b; }
[data-prd-git-panel] .prd-git-release-footer > details { margin-block: 6px; padding: 8px 12px; border-radius: 8px; background: #f8fafc; font-size: 12px; color: #48576a; }
[data-prd-git-panel] .prd-git-locations dd { margin: 0 0 8px; overflow-wrap: anywhere; color: #566579; }
[data-prd-git-panel] :is(a, button, summary):focus-visible { outline: 2px solid #18578b; outline-offset: 3px; }
[data-prd-git-panel] .prd-git-meta { display: block; margin: 4px 0 0; overflow-wrap: anywhere; }
[data-prd-git-panel] .prd-git-meta { color: #48576a; font-size: .875em; }
[data-prd-git-panel] .prd-git-compare { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%, 12rem),1fr)); gap: 6px; margin: 8px 0; }
[data-prd-git-panel] .prd-git-compare > div, [data-prd-git-panel] .prd-git-original-fragment { background: #f1f5f9; padding: 6px 8px; border-radius: 6px; overflow-wrap: anywhere; }
[data-prd-git-panel] [data-change]:has(> details[open]) > .prd-git-compare { display: none; }
[data-prd-git-panel] .prd-git-original-fragment + .prd-git-original-fragment { margin-block-start: 6px; }
[data-prd-git-panel] .prd-git-table { overflow-x: auto; }
[data-prd-git-panel] [data-prd-git-current-document] { display: none; }
[data-prd-git-panel] [data-prd-git-current-document]:target { display: block; }
[data-prd-git-panel] [data-prd-git-current-document]:has(:target) { display: block; }
[data-prd-git-removal] { color: #8e2634; background: #fbeeee !important; border-inline-start: 3px solid #a8434a; padding: 6px 8px; white-space: pre-wrap; }
li[data-prd-git-removal] { list-style: none; counter-increment: list-item 0; }
[data-prd-git-current-document] [data-prd-git-removal]:not(:target) { display: none; }
[data-prd-git-unlocated] { color: #48576a; background: #edf3f8; border-inline-start: 3px solid #66839d; padding: 6px 8px; }
[data-prd-git-current-document] [data-prd-git-unlocated]:not(:target) { display: none; }
[data-prd-git-current-document] :target, [data-prd-git-targeted] { outline: 2px solid #18578b; outline-offset: -2px; scroll-margin-block: 12px; }
[data-prd-git-panel] [data-change] { border: 1px solid #e2e7ee; border-inline-start: 3px solid #418b65; background: #fcfdff; margin: 8px 0; padding: 10px 12px; border-radius: 8px; font-size: 13px; }
[data-prd-git-panel] [data-change="remove"] { border-inline-start-color: #a8434a; }
[data-prd-git-panel] [data-change="modify"] { border-inline-start-color: #417cb6; }
[data-prd-git-panel] [data-change="mixed"] { border-inline-start-color: #78899b; }
[data-prd-git-panel] [data-change] > strong { font-weight: 600; }
[data-prd-git-panel] .prd-git-item-number { margin-inline-end: 6px; font-size: 12px; font-variant-numeric: tabular-nums; color: #566579; }
[data-prd-git-panel] [data-change] > details { margin: 6px 0 0; padding: 0; border: 0; background: transparent; font-size: 12px; }
[data-prd-git-panel] [data-change] > details > summary { color: #48576a; }
[data-prd-git-panel] [data-change] > details > summary:hover { color: #18578b; }
[data-prd-git-panel] .prd-git-label { display: inline-block; border: 1px solid currentColor; border-radius: 999px; padding: 0 7px; font-size: 11px; line-height: 1.6; margin-inline-start: 6px; vertical-align: .08em; }
[data-prd-git-panel] .prd-git-label[data-prd-git-kind="add"] { color: #237a4b; background: #eaf6ee; }
[data-prd-git-panel] .prd-git-label[data-prd-git-kind="modify"], [data-prd-git-panel] .prd-git-label[data-prd-git-kind="edit"], [data-prd-git-panel] .prd-git-label[data-prd-git-kind="rename"] { color: #1e5da8; background: #edf4ff; }
[data-prd-git-panel] .prd-git-label[data-prd-git-kind="remove"] { color: #a43f4b; background: #fbeeee; }
[data-prd-git-panel] table { border-collapse: collapse; width: 100%; }
[data-prd-git-panel] td, [data-prd-git-panel] th { border: 1px solid #bdc6d0; padding: 4px 6px; text-align: start; }
[data-prd-git-panel] pre { white-space: pre-wrap; overflow-wrap: anywhere; margin-block: 4px; font: inherit; }
button[data-prd-git-badge]::after { content: "变更"; margin-inline-start: 5px; padding: 0 5px; border-radius: 999px; background: #e4f2ff; color: #18578b; font-size: 11px; }
[data-prd-git-open] { margin: 4px 8px; padding: 4px 8px; border: 1px solid #bdc6d0; border-radius: 4px; color: #182534; background: #fff; }
[data-prd-git-row="add"], [data-prd-git-row="add"] > :is(td, th) { background: #eaf6ee !important; border-block-end: 2px solid #418b65 !important; }
[data-prd-git-row="modify"], [data-prd-git-row="modify"] > :is(td, th) { background: #fff4e5 !important; border-block-end: 2px solid #a16622 !important; }
[data-prd-git-caption]::after { content: attr(data-prd-git-caption); margin-inline-start: 6px; border-radius: 999px; padding: 0 6px; font: 11px/1.6 system-ui, sans-serif; color: #182534; background: #fff; border: 1px solid currentColor; }
[data-prd-git-panel]:not([data-prd-git-drawer]) { max-width: 860px; margin: 24px auto !important; padding: 28px !important; border: 1px solid #e3e8ef; border-radius: 14px; box-shadow: 0 8px 28px #14233a0d; }
[data-prd-git-panel]:not([data-prd-git-drawer]) > h1 { margin-top: 8px; }
`;

const offlineChangeLabels = { add: '新增', edit: '变更', modify: '变更', remove: '删除', rename: '更名' } as const;
const documentId = (number: number, id: string) => `current-prd-${number}-${id}`;
const changeTargetId = (number: number, id: string) => `prd-change-${number}-${id}`;
const unlocatedText = '本包当前 PRD 中无法定位到具体内容。';
const offlineDateFormatter = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

function releaseDateParts(publishedAt: string) {
  const date = new Date(publishedAt);
  if (Number.isNaN(date.getTime())) return { year: '未知年份', short: '未知时间', full: 'Invalid Date' };
  const parts = Object.fromEntries(offlineDateFormatter.formatToParts(date).map(({ type, value }) => [type, value]));
  const year = parts.year ?? '未知年份';
  const short = `${parts.month ?? '??'}月${parts.day ?? '??'}日 ${parts.hour ?? '??'}:${parts.minute ?? '??'}:${parts.second ?? '??'}`;
  return { year, short, full: `${year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}` };
}

function historySummaryHtml(release: PrdGitRelease) {
  const summary = release.historySummary?.trim() || release.summary.trim();
  if (!summary) return '';
  const paragraphs = summary.split(/\n\s*\n/u).map((paragraph) => '<p>' + escape(paragraph) + '</p>').join('');
  return '<section class="prd-git-section"><h3 class="prd-git-section-title">历史记录</h3><div class="prd-git-history-summary">' + paragraphs + '</div></section>';
}

function historyLink(href: string, label: string, attributes: string) {
  return '<a class="prd-git-icon-link" href="' + escape(href) + '" aria-label="' + escape(label) + '" title="' + escape(label) + '" ' + attributes + '>'
    + '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">'
    + '<path d="M10 13a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-2 2m3 5a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l2-2"/></svg></a>';
}

function markContent(block: ReturnType<typeof prdGitBlocks>[number]) {
  if (block.cells) {
    return { selector: block.kind === '表头' ? 'thead tr' : 'tbody tr', contents: block.cells.map((cell) => marked.parseInline(cell, { async: false })) };
  }
  if (block.kind === '有序列表起始编号') return { selector: 'ol', contents: [block.text.slice(0, -1)] };
  if (block.kind === '标题') {
    const heading = marked.lexer(block.text)[0] as Tokens.Heading;
    return { selector: 'h' + heading.depth, contents: [marked.parseInline(heading.text, { async: false })] };
  }
  if (block.kind === '列表项') return { selector: 'li', contents: [marked.parse(block.text.replace(/^\[[x ]\] /u, ''), { async: false })] };
  if (block.kind === '段落') return { selector: 'p', contents: [marked.parseInline(block.text, { async: false })] };
  if (block.kind === '正文') {
    const token = marked.lexer(block.text)[0];
    const selector = token?.type === 'code' ? 'pre' : token?.type === 'blockquote' ? 'blockquote' : '';
    if (selector) return { selector, contents: [marked.parse(block.text, { async: false })] };
  }
}

export function buildPrdGitOfflineVersions(releases: PrdGitRelease[], records: PagePrdRecords, packageCommit?: string): PrdGitOfflineVersion[] {
  const blocksByPage = new Map<string, ReturnType<typeof prdGitBlocks>>();
  const blockSignatures = new Map<ReturnType<typeof prdGitBlocks>[number], string | undefined>();
  return releases.map((release, index) => {
    const isCurrentRelease = index === releases.length - 1 && (!packageCommit || release.commitHash === packageCommit);
    const pages = new Map<string, PrdGitOfflineMark[]>();
    const removals = new Map<string, PrdGitOfflineRemoval[]>();
    const topicDescriptions = new Map(release.prdTopics?.flatMap(({ description, changeIds }) =>
      changeIds.map((id) => [id, description] as const)));
    for (const change of release.changes) {
      const { id, pageId, kind, location, after, anchor } = change;
      if (!Object.hasOwn(records, pageId) || records[pageId].missing) continue;
      if (!blocksByPage.has(pageId)) {
        const blocks = prdGitBlocks(records[pageId].content);
        blocksByPage.set(pageId, blocks);
        for (const block of blocks) blockSignatures.set(block, prdGitFragmentVisibleSignature(block, block.kind));
      }
      const blocks = blocksByPage.get(pageId)!;
      const describeBlock = (block: typeof blocks[number]) => {
        const content = markContent(block);
        if (!content) return;
        const signature = JSON.stringify(content);
        const matching = blocks.filter((item) => JSON.stringify(markContent(item)) === signature);
        return { ...content, occurrence: matching.indexOf(block), count: matching.length };
      };
      if (kind === 'remove') {
        const resolve = (text?: string) => {
          if (!text) return;
          const matches = blocks.filter((block) => block.visibleText === text);
          return matches.length === 1 ? matches[0] : undefined;
        };
        const pairs = anchor?.previous && anchor.next ? blocks.flatMap((block, at) =>
          block.visibleText === anchor.next && blocks[at - 1]?.visibleText === anchor.previous ? [at] : []) : [];
        const previous = pairs.length === 1 ? blocks[pairs[0] - 1] : resolve(anchor?.previous);
        const next = pairs.length === 1 ? blocks[pairs[0]] : resolve(anchor?.next);
        // One surviving, unique neighbour can still locate the deletion in a later package.
        const neighboursAgree = !previous || !next || blocks.indexOf(previous) + 1 === blocks.indexOf(next);
        const before = neighboursAgree && next ? describeBlock(next) : undefined;
        const afterBlock = neighboursAgree && previous ? describeBlock(previous) : undefined;
        const target = before ? { block: before, after: false } : afterBlock ? { block: afterBlock, after: true }
          : anchor?.empty && !blocks.length ? { empty: true as const } : undefined;
        if (target) {
          const items = removals.get(pageId) ?? [];
          const text = release.descriptions[id] || topicDescriptions.get(id)
            || prdGitChangePreview(change.before ?? { text: prdGitChangeTitle(change) });
          items.push({ id, text, anchor: target });
          removals.set(pageId, items);
        }
        continue;
      }
      if (!after) continue;
      const blockKind = location.split(' / ').at(-1)?.replace(/ \d+$/u, '');
      const visible = prdGitFragmentVisibleSignature(after, blockKind);
      const candidates = blocks.filter((block) => block.kind === blockKind && (visible === undefined
        ? block.text === after.text && JSON.stringify(block.cells) === JSON.stringify(after.cells)
          && JSON.stringify(block.headers) === JSON.stringify(after.headers)
        : blockSignatures.get(block) === visible));
      const anchored = anchor && candidates.filter((item) => {
        const at = blocks.indexOf(item);
        return (!anchor.previous || blocks[at - 1]?.visibleText === anchor.previous)
          && (!anchor.next || blocks[at + 1]?.visibleText === anchor.next);
      });
      // Ordinals are reliable for the current release; older duplicates need surviving anchors.
      const block = candidates.length === 1 ? candidates[0] : anchored?.length === 1 ? anchored[0]
        : isCurrentRelease ? candidates.find((item) => prdGitBlockLocation(item) === location) : undefined;
      if (!block) continue;
      const content = describeBlock(block);
      if (!content) continue;
      const marks = pages.get(pageId) ?? [];
      marks.push({ id, kind, ...content });
      pages.set(pageId, marks);
    }
    return { number: index + 1, pages: Object.fromEntries(pages), removals: Object.fromEntries(removals) };
  });
}

function renderFragment(fragment: PrdFragment) {
  if (!fragment.cells) return '<pre>' + escape(fragment.text || '空白 PRD') + '</pre>';
  return '<div class="prd-git-table"><table><thead><tr>' + (fragment.headers ?? []).map((cell) => '<th scope="col">' + escape(cell) + '</th>').join('')
    + '</tr></thead><tbody><tr>' + fragment.cells.map((cell) => '<td>' + escape(cell) + '</td>').join('') + '</tr></tbody></table></div>';
}

function packageCommitLines(releases: PrdGitRelease[], packageCommit: string) {
  const latestRelease = releases.at(-1);
  return [
    '本包 Git 提交：' + packageCommit,
    '最新正式记录对应提交：' + (latestRelease?.commitHash ?? (latestRelease ? '旧版，未绑定 Git 提交' : '暂无正式发布记录')),
  ];
}

export function renderPrdGitHistory(releases: PrdGitRelease[], pages: PrdGitPage[] | undefined, records: PagePrdRecords,
  versions?: PrdGitOfflineVersion[], packageCommit?: string) {
  const offlineVersions = versions ?? buildPrdGitOfflineVersions(releases, records, packageCommit);
  const packageInfo = packageCommit
    ? '<details class="prd-git-technical"><summary>本包技术信息</summary>'
      + packageCommitLines(releases, packageCommit).map((line) => '<p>' + escape(line) + '</p>').join('') + '</details>' : '';
  const currentTitles = prdGitPageTitles(pages);
  const numbers = new Map(releases.map(({ id }, index) => [id, index + 1]));
  const historyItems = [...releases].reverse().map((release, index) => {
    const number = releases.length - index;
    const version = offlineVersions[number - 1];
    const info = prdGitReleaseInfo(release, number, currentTitles);
    const topics = groupPrdGitTopics(release);
    const previous = release.previousId ? numbers.get(release.previousId) : undefined;
    const matchingPrevious = previous && (!release.comparisonCommitHash || releases[previous - 1].commitHash === release.comparisonCommitHash);
    const before = matchingPrevious ? '第 ' + previous + ' 版原文' : '变更前原文';
    const after = '第 ' + number + ' 版原文';
    const routeLink = (pageId: string) => currentTitles.has(pageId)
      ? historyLink('./index.html#page=' + encodeURIComponent(pageId), '打开原型页面', 'data-prd-git-route') : '';
    const hasCurrentPrd = (pageId: string) => Object.hasOwn(records, pageId) && !records[pageId].missing;
    const prototypeChanges = release.prototypeChanges ?? [];
    const renderPrototype = ({ pageId, kind, description }: typeof prototypeChanges[number]) =>
      '<li>'
      + '<span class="prd-git-label" data-prd-git-kind="' + kind + '">' + offlineChangeLabels[kind] + '</span>'
      + (description ? '<pre>' + escape(description) + '</pre>' : '')
      + (kind === 'remove' ? '<span class="prd-git-meta">页面已删除</span>'
        : currentTitles.has(pageId) ? '' : '<span class="prd-git-meta">本包中无法定位原型页面</span>') + '</li>';
    const renderDocument = (pageId: string, changes: PrdGitChange[]) => {
      const canOpen = hasCurrentPrd(pageId);
      const unavailable = canOpen ? '' : '<span class="prd-git-meta">本包中无可打开的当前 PRD</span>';
      const fragmentsFor = (change: PrdGitChange) => [[before, change.before, change.after], [after, change.after, change.before]] as const;
      const renderOriginal = (change: PrdGitChange) => {
        const match = change.kind === 'remove' ? version.removals?.[pageId]?.some(({ id }) => id === change.id)
          : version.pages[pageId]?.some(({ id }) => id === change.id);
        const jump = canOpen ? '<a class="prd-git-location-link" href="./changes.html#' + encodeURIComponent(changeTargetId(number, change.id))
          + '" data-prd-git-prd data-prd-git-change="' + escape(change.id) + '"' + (match ? '' : ' data-prd-git-unlocated-jump')
          + '>' + (match ? '定位到当前 PRD' : '打开当前 PRD（无法定位具体内容）') + '</a>' : '';
        const originals = fragmentsFor(change).map(([label, value]) => value
          ? '<div class="prd-git-original-fragment">' + label + renderFragment(value) + '</div>' : '').join('');
        return '<div class="prd-git-original-location"><pre>' + escape(change.location) + '</pre>' + jump + '</div>' + originals;
      };
      const labelHtml = (kind: PrdGitChange['kind']) => '<span class="prd-git-label" data-prd-git-kind="' + kind + '">' + offlineChangeLabels[kind] + '</span>';
      const numberHtml = (index: number, count: number) => count > 1 ? '<span class="prd-git-item-number">' + (index + 1) + '.</span>' : '';
      const originalDetails = (content: string) => '<details><summary>展开原文与定位</summary>' + content + '</details>';
      const pageTopics = topics.get(pageId);
      if (pageTopics) {
        return unavailable + pageTopics.map(({ description, changes, kind }, index) =>
          '<article data-change="' + (kind || 'mixed') + '">' + numberHtml(index, pageTopics.length)
          + '<strong>' + escape(description) + '</strong>' + (kind ? labelHtml(kind) : '')
          + originalDetails(changes.map(renderOriginal).join('')) + '</article>').join('');
      }
      return unavailable + changes.map((change, index) => {
        const description = release.descriptions[change.id];
        const preview = change.kind === 'modify' || !description ? fragmentsFor(change).map(([label, value, other]) => value
          ? '<div><div class="prd-git-meta">' + label + '</div>' + escape(prdGitChangePreview(value, other)) + '</div>' : '').join('') : '';
        return '<article data-change="' + change.kind + '">'
          + numberHtml(index, changes.length) + '<strong>' + escape(prdGitChangeTitle(change)) + '</strong>' + labelHtml(change.kind)
          + (description ? '<pre>' + escape(description) + '</pre>' : '')
          + (preview ? '<div class="prd-git-compare">' + preview + '</div>' : '')
          + originalDetails(renderOriginal(change)) + '</article>';
      }).join('');
    };
    const pageIds = new Set([...prototypeChanges.map(({ pageId }) => pageId), ...info.groups.keys()]);
    const ordinary = [...pageIds].filter((id) => !id.startsWith(FREE_PRD_PREFIX));
    const pageSections = ordinary.map((id) => {
      const pages = prototypeChanges.filter(({ pageId }) => pageId === id);
      const changes = info.groups.get(id) ?? [];
      return '<section data-prd-git-page="' + escape(id) + '"><h4>' + escape(pages[0]?.title || info.title(id)) + routeLink(id) + '</h4>'
        + (pages.length ? '<h5>原型页面</h5><ul>' + pages.map(renderPrototype).join('') + '</ul>' : '')
        + (changes.length ? '<h5>页面需求 PRD</h5>' + renderDocument(id, changes) : '') + '</section>';
    }).join('');
    const freeSections = [...info.groups].filter(([id]) => id.startsWith(FREE_PRD_PREFIX)).map(([id, changes]) =>
      '<section class="prd-git-free-prd" data-prd-git-page="' + escape(id) + '"><h4>' + escape(info.title(id))
      + (hasCurrentPrd(id) ? historyLink('./changes.html#' + encodeURIComponent(documentId(number, id)), '打开当前 PRD', 'data-prd-git-prd') : '') + '</h4>'
      + '<h5>自由需求 PRD</h5>' + renderDocument(id, changes) + '</section>').join('');
    const locations = [...info.groups.keys()].map((id) => {
      const record = Object.hasOwn(records, id) ? records[id] : undefined;
      return '<dt>' + escape(info.title(id)) + '</dt><dd>' + escape(id)
        + (record ? '<br>' + escape(record.path) : '') + '</dd>';
    }).join('');
    const locationTitle = [...info.groups.keys()].every((id) => id.startsWith(FREE_PRD_PREFIX)) ? '文档定位信息' : '页面定位信息';
    const versionHeading = [info.heading, release.versionName, release.prototypeName].filter(Boolean).join(' · ');
    const date = releaseDateParts(release.publishedAt);
    const technical = [
      '版本：' + versionHeading,
      '发布时间：' + date.full,
      release.commitHash ? 'Git 提交：' + release.commitHash : '旧版，未绑定 Git 提交',
      release.comparisonCommitHash ? '差异比较起点：' + release.comparisonCommitHash : '',
      release.previousId ? '上一版本 ID：' + release.previousId : '',
      info.pages ? '涉及页面：' + info.pages : '',
      info.stats ? '变更统计：' + info.stats : '',
      ...(release.files ?? []).map((file) => '变更文件：' + file),
    ].filter(Boolean);
    const technicalInfo = '<details class="prd-git-technical"><summary>技术信息</summary>'
      + technical.map((line) => '<p>' + escape(line) + '</p>').join('') + '</details>';
    const detailSections = pageSections + freeSections;
    return {
      year: date.year,
      html: '<details data-prd-git-release="' + number + '"><summary><time class="prd-git-release-time" datetime="'
        + escape(release.publishedAt) + '">' + escape(date.short) + '</time><span class="prd-git-summary">'
        + escape(release.summary) + '</span></summary><div class="prd-git-release-body">'
        + '<section class="prd-git-section"><h3 class="prd-git-version-title">' + escape(versionHeading) + '</h3></section>'
        + historySummaryHtml(release)
        + '<section class="prd-git-section"><h3 class="prd-git-section-title">变更明细</h3>'
        + (detailSections || '<p>暂无变更明细</p>') + '</section><div class="prd-git-release-footer">' + technicalInfo
        + (locations ? '<details class="prd-git-locations"><summary>' + locationTitle + '</summary><dl>' + locations + '</dl></details>' : '')
        + '</div></div></details>',
    };
  });
  const years = new Map<string, string[]>();
  for (const item of historyItems) {
    const items = years.get(item.year) ?? [];
    items.push(item.html);
    years.set(item.year, items);
  }
  const hasMultipleYears = years.size > 1;
  const history = [...years].map(([year, items]) => '<section data-prd-git-year="' + escape(year) + '"'
    + (hasMultipleYears ? '' : ' data-prd-git-single-year') + '>'
    + (hasMultipleYears ? '<h3>' + escape(year) + '年</h3>' : '') + items.join('') + '</section>').join('');
  return '<section data-prd-git-history-list>' + (history || (packageCommit ? '' : '<p>暂无正式发布记录</p>'))
    + packageInfo + '</section>';
}

export function renderPrdGitStandaloneDocuments(releases: PrdGitRelease[], pages: PrdGitPage[] | undefined, records: PagePrdRecords,
  versions = buildPrdGitOfflineVersions(releases, records)) {
  const titles = prdGitPageTitles(pages);
  return releases.flatMap((release, index) => {
    const version = versions[index];
    const ids = new Set(release.changes.map(({ pageId }) => pageId));
    return [...ids].map((id) => {
      const record = Object.hasOwn(records, id) ? records[id] : undefined;
      if (!record || record.missing) return '';
      const blocks = prdGitBlocks(record.content);
      const marks = new Map<typeof blocks[number], PrdGitOfflineMark>();
      const findBlock = (mark: Omit<PrdGitOfflineMark, 'id' | 'kind'>) => {
        const candidates = blocks.filter((block) => JSON.stringify(markContent(block))
          === JSON.stringify({ selector: mark.selector, contents: mark.contents }));
        return candidates.length === mark.count ? candidates[mark.occurrence] : undefined;
      };
      for (const mark of version.pages[id] ?? []) {
        const block = findBlock(mark);
        if (block) marks.set(block, mark);
      }
      const removed = (item: PrdGitOfflineRemoval) => '<div data-prd-git-removal id="'
        + escape(changeTargetId(version.number, item.id)) + '">已删除 · ' + escape(item.text) + '</div>';
      const removals = (version.removals?.[id] ?? []).map((item) => ({ item, block: 'block' in item.anchor ? findBlock(item.anchor.block) : undefined }));
      const body = blocks.map((block) => {
        const item = marks.get(block);
        const mark = item ? ' data-prd-git-row="' + item.kind + '"'
          + (item.id ? ' id="' + escape(changeTargetId(version.number, item.id)) + '"' : '') : '';
        const content = block.cells
          ? '<table><tbody><tr' + mark + '>' + block.cells.map((cell) => '<td>' + escape(cell) + '</td>').join('') + '</tr></tbody></table>'
          : '<pre' + mark + '>' + escape(block.text) + '</pre>';
        const adjacentRemovals = (after: boolean) => removals.filter(({ item: removal, block: target }) => target === block
          && 'after' in removal.anchor && removal.anchor.after === after).map(({ item: removal }) => removed(removal)).join('');
        return adjacentRemovals(false) + content + adjacentRemovals(true);
      }).join('');
      const emptyRemovals = removals.filter(({ item }) => 'empty' in item.anchor).map(({ item }) => removed(item)).join('');
      const resolved = new Set([...marks.values()].map(({ id }) => id).concat(removals.map(({ item }) => item.id)));
      const unlocated = release.changes.filter((change) => change.pageId === id && !resolved.has(change.id))
        .map((change) => '<p data-prd-git-unlocated id="' + escape(changeTargetId(version.number, change.id)) + '">' + unlocatedText + '</p>').join('');
      return '<section data-prd-git-current-document id="' + escape(documentId(version.number, id)) + '"><h2>'
        + escape(release.pageTitles?.[id] || titles.get(id) || id) + ' · 本包当前 PRD</h2>' + unlocated + body + emptyRemovals
        + '<details><summary>Markdown 原文</summary><pre>' + escape(record.content || '空白 PRD')
        + '</pre></details><a href="#prd-git-history">返回版本记录</a></section>';
    });
  }).join('');
}

export function renderPrdGitChangelog(releases: PrdGitRelease[], packageCommit?: string) {
  const packageInfo = packageCommit
    ? '<details><summary>本包技术信息</summary>\n\n' + packageCommitLines(releases, packageCommit).join('\n\n') + '\n\n</details>\n\n' : '';
  const historyItems = [...releases].reverse().map((release, index) => {
    const number = releases.length - index;
    const info = prdGitReleaseInfo(release, number, new Map());
    const topics = groupPrdGitTopics(release);
    const documentChanges = (pageId: string, items: PrdGitChange[]) => topics.get(pageId)?.map(({ description }) => '- ' + description)
      ?? items.map((change) => '- ' + offlineChangeLabels[change.kind]
        + ' ' + change.location + (release.descriptions[change.id] ? ' · ' + release.descriptions[change.id] : ''));
    const prototypes = release.prototypeChanges ?? [];
    const ids = new Set([...prototypes.map(({ pageId }) => pageId), ...info.groups.keys()]);
    const pageSections = [...ids].filter((id) => !id.startsWith(FREE_PRD_PREFIX)).flatMap((id) => {
      const pages = prototypes.filter(({ pageId }) => pageId === id);
      const changes = info.groups.get(id) ?? [];
      return ['##### ' + (pages[0]?.title || info.title(id)),
        ...(pages.length ? ['###### 原型页面', ...pages.map(({ kind, description }) => '- ' + offlineChangeLabels[kind]
          + (description ? ' · ' + description : ''))] : []),
        ...(changes.length ? ['###### 页面需求 PRD', ...documentChanges(id, changes)] : [])];
    });
    const freePrds = [...info.groups].filter(([id]) => id.startsWith(FREE_PRD_PREFIX)).flatMap(([id, items]) =>
      ['##### ' + info.title(id), '###### 自由需求 PRD', ...documentChanges(id, items)]);
    const date = releaseDateParts(release.publishedAt);
    const technical = [
      '版本：' + [info.heading, release.versionName, release.prototypeName].filter(Boolean).join(' · '),
      '发布时间：' + date.full,
      release.commitHash ? 'Git 提交 `' + release.commitHash + '`' : '旧版，未绑定 Git 提交',
      release.comparisonCommitHash ? '差异比较起点 `' + release.comparisonCommitHash + '`' : '',
      release.previousId ? '上一版本 ID `' + release.previousId + '`' : '',
      info.pages ? '涉及页面：' + info.pages : '',
      info.stats ? '变更统计：' + info.stats : '',
      ...(release.files ?? []).map((file) => '变更文件 `' + file + '`'),
    ].filter(Boolean);
    const longSummary = release.historySummary?.trim();
    const details = [...pageSections, ...freePrds];
    return {
      year: date.year,
      markdown: [
        '### ' + date.short,
        release.summary,
        ...(longSummary ? ['#### 历史记录', longSummary] : []),
        '#### 变更明细',
        ...(details.length ? details : ['暂无变更明细']),
        '<details><summary>技术信息</summary>',
        '',
        ...technical,
        '',
        '</details>',
      ].join('\n\n'),
    };
  });
  const years = new Map<string, string[]>();
  for (const item of historyItems) {
    const items = years.get(item.year) ?? [];
    items.push(item.markdown);
    years.set(item.year, items);
  }
  const hasMultipleYears = years.size > 1;
  const history = [...years].map(([year, items]) => [
    ...(hasMultipleYears ? ['## ' + year + '年'] : []),
    ...items,
  ].join('\n\n')).join('\n\n');
  return '# 更新记录\n\n' + (packageInfo + history || '暂无正式发布记录').trimEnd() + '\n';
}
