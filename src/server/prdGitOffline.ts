import {
  prdGitChangeLabels, prdGitChangePreview, prdGitChangeTitle, prdGitPageTitles, prdGitReleaseInfo,
  type PrdFragment, type PrdGitPage, type PrdGitRelease,
} from '../common/prdGit.ts';
import type { PagePrdRecords } from '../common/pagePrdRecords.ts';

const escape = (value: string) => value.replace(/[&<>"']/gu, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]!);

export const prdGitOfflineCss = `
[data-prd-git-panel] { box-sizing: border-box; color: #182534; background: #fff; font: 14px/1.5 system-ui, sans-serif; }
[data-prd-git-drawer] { position: fixed; top: 0; right: 0; bottom: 0; width: min(570px, 90vw); z-index: 2147483646; overflow: auto; padding: 1rem; box-shadow: 0 0 20px #14233a33; pointer-events: auto; }
[data-prd-git-panel] summary, [data-prd-git-open], [data-prd-git-panel] button { cursor: pointer; }
[data-prd-git-panel] details { margin-block: 12px; border: 1px solid #dce2ea; border-radius: 6px; padding: 8px; }
[data-prd-git-panel] :is(a, button, summary):focus-visible { outline: 2px solid #18578b; outline-offset: 3px; }
[data-prd-git-panel] .prd-git-summary, [data-prd-git-panel] .prd-git-meta { display: block; margin: 4px 0 0; overflow-wrap: anywhere; }
[data-prd-git-panel] .prd-git-summary { white-space: pre-wrap; }
[data-prd-git-panel] .prd-git-meta { color: #48576a; font-size: .875em; }
[data-prd-git-panel] .prd-git-actions { display: flex; flex-wrap: wrap; gap: 4px 14px; align-items: baseline; }
[data-prd-git-panel] .prd-git-compare { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%, 12rem),1fr)); gap: 6px; margin: 8px 0; }
[data-prd-git-panel] .prd-git-compare > div { background: #ffffff9c; padding: 6px 8px; border-radius: 4px; overflow-wrap: anywhere; }
[data-prd-git-panel] .prd-git-table { overflow-x: auto; }
[data-prd-git-panel] [data-prd-git-current-document] { display: none; }
[data-prd-git-panel] [data-prd-git-current-document]:target { display: block; }
[data-prd-git-panel] [data-change] { border-block-end: 2px solid #418b65; background: #eaf6ee; margin: 8px 0; padding: 8px; }
[data-prd-git-panel] [data-change="remove"] { background: #fbeeee; border-color: #a8434a; }
[data-prd-git-panel] [data-change="modify"] { background: #fff4e5; border-color: #a16622; }
[data-prd-git-panel] .prd-git-label { border: 1px solid currentColor; border-radius: 999px; padding: 0 6px; font-size: 12px; margin-inline-start: 6px; }
[data-prd-git-panel] table { border-collapse: collapse; width: 100%; }
[data-prd-git-panel] td, [data-prd-git-panel] th { border: 1px solid #bdc6d0; padding: 4px 6px; text-align: start; }
[data-prd-git-panel] pre { white-space: pre-wrap; overflow-wrap: anywhere; margin-block: 4px; font: inherit; }
button[data-prd-git-badge]::after { content: "变更"; margin-inline-start: 5px; padding: 0 5px; border-radius: 999px; background: #e4f2ff; color: #18578b; font-size: 11px; }
[data-prd-git-open] { margin: 4px 8px; padding: 4px 8px; border: 1px solid #bdc6d0; border-radius: 4px; color: #182534; background: #fff; }
`;

function renderFragment(fragment: PrdFragment) {
  if (!fragment.cells) return '<pre>' + escape(fragment.text || '空白 PRD') + '</pre>';
  return '<div class="prd-git-table"><table><thead><tr>' + (fragment.headers ?? []).map((cell) => '<th scope="col">' + escape(cell) + '</th>').join('')
    + '</tr></thead><tbody><tr>' + fragment.cells.map((cell) => '<td>' + escape(cell) + '</td>').join('') + '</tr></tbody></table></div>';
}

export function renderPrdGitHistory(releases: PrdGitRelease[], pages: PrdGitPage[] | undefined, records: PagePrdRecords, hasReader: boolean) {
  const currentTitles = prdGitPageTitles(pages);
  const numbers = new Map(releases.map(({ id }, index) => [id, index + 1]));
  return [...releases].reverse().map((release, index) => {
    const number = releases.length - index;
    const info = prdGitReleaseInfo(release, number, currentTitles);
    const previous = release.previousId ? numbers.get(release.previousId) : undefined;
    const before = previous ? '第 ' + previous + ' 版原文' : '变更前原文';
    const after = '第 ' + number + ' 版原文';
    const sections = [...info.groups].map(([pageId, changes]) => {
      const url = './index.html#page=' + encodeURIComponent(pageId);
      const record = Object.hasOwn(records, pageId) ? records[pageId] : undefined;
      const present = currentTitles.has(pageId);
      const routeLink = present
        ? '<a href="' + url + '" data-prd-git-route>查看原型页面</a>'
        : '<span class="prd-git-meta">' + (pages ? '本包中已无此页面' : '本包中无法定位原型页面') + '</span>';
      const prdLink = record && !record.missing && (present || !pages)
        ? '<a href="' + (hasReader && present
          ? url + '&amp;prd=1' : './changes.html#' + encodeURIComponent('current-prd-' + pageId)) + '" data-prd-git-prd>查看本包当前 PRD</a>'
        : '<span class="prd-git-meta">本包中无可打开的当前 PRD</span>';
      const items = changes.map((change) => {
        const description = release.descriptions[change.id];
        const fragments = [[before, change.before, change.after], [after, change.after, change.before]] as const;
        const preview = fragments.map(([label, value, other]) => value
          ? '<div><div class="prd-git-meta">' + label + '</div>' + escape(prdGitChangePreview(value, other)) + '</div>' : '').join('');
        const originals = fragments.map(([label, value]) => value
          ? '<div>' + label + '</div>' + renderFragment(value) : '').join('');
        return '<article data-change="' + change.kind + '"><strong>' + escape(prdGitChangeTitle(change)) + '</strong>'
          + '<span class="prd-git-label">' + prdGitChangeLabels[change.kind] + '</span>'
          + (description ? '<pre>' + escape(description) + '</pre>' : '')
          + '<div class="prd-git-compare">' + preview + '</div><details><summary>展开原文与定位</summary>'
          + '<pre>' + escape(change.location) + '</pre>' + originals + '</details></article>';
      }).join('');
      return '<section data-prd-git-page="' + escape(pageId) + '"><h3>' + escape(info.title(pageId)) + ' · ' + changes.length + ' 项</h3>'
        + '<div class="prd-git-actions">' + routeLink + prdLink + '</div><details><summary>页面定位信息</summary><pre>'
        + escape(pageId) + (record ? '\n' + escape(record.path) : '') + '</pre></details>' + items + '</section>';
    }).join('');
    return '<details data-prd-git-release><summary><strong>' + escape(info.heading) + '</strong>'
      + '<span class="prd-git-summary">' + escape(release.summary) + '</span>'
      + '<span class="prd-git-meta">' + escape([info.pages, info.stats, info.timestamp].filter(Boolean).join(' · ')) + '</span>'
      + '</summary>' + sections + '</details>';
  }).join('') || '<p>暂无发布版本</p>';
}

export function renderPrdGitStandaloneDocuments(releases: PrdGitRelease[], pages: PrdGitPage[] | undefined, records: PagePrdRecords, hasReader: boolean) {
  const titles = prdGitPageTitles(pages);
  const ids = new Set(releases.flatMap(({ changes }) => changes.map(({ pageId }) => pageId)));
  return [...ids].map((id) => {
    const record = Object.hasOwn(records, id) ? records[id] : undefined;
    if (!record || record.missing || (pages && (!titles.has(id) || hasReader))) return '';
    return '<section data-prd-git-current-document id="' + escape('current-prd-' + id) + '"><h2>'
      + escape(titles.get(id) || id) + ' · 本包当前 PRD</h2><p>Markdown 原文</p><pre>'
      + escape(record.content || '空白 PRD') + '</pre><a href="#prd-git-history">返回版本记录</a></section>';
  }).join('');
}
