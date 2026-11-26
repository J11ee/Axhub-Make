import { FREE_PRD_PREFIX, prdGitChangeLabels, type PrdGitOfflineMark, type PrdGitOfflineVersion } from '../common/prdGit';
import { pagePrdId } from '../common/pagePrd';

type PrdGitWindow = Window & { __AXHUB_PRD_GIT__?: { history: string; css: string; versions: PrdGitOfflineVersion[] } };

const ARTICLE_ID = 'data-axhub-annotation-directory-markdown-id';
const PAGE_PRD_PREFIX = pagePrdId('');
const normalizeText = (text: string | null) => (text ?? '').replace(/\s+/gu, ' ').trim();

function elementText(element: Element) {
  const copy = element.cloneNode(true) as Element;
  copy.querySelectorAll('ol, ul').forEach((list) => list.remove());
  copy.querySelectorAll('[data-prd-git-removal]').forEach((marker) => marker.remove());
  copy.querySelectorAll('br').forEach((lineBreak) => lineBreak.replaceWith(' '));
  return normalizeText(copy.textContent);
}

export function createExportPrdGit(navigate: (pageId: string) => void, openPrd: (pageId: string) => boolean) {
  const data = (window as PrdGitWindow).__AXHUB_PRD_GIT__;
  if (!data) return null;
  const opener = document.createElement('button');
  opener.type = 'button';
  opener.textContent = '版本记录';
  opener.dataset.prdGitOpen = '';
  const drawer = document.createElement('section');
  drawer.dataset.prdGitPanel = '';
  drawer.dataset.prdGitDrawer = '';
  drawer.hidden = true;
  drawer.setAttribute('aria-label', '版本记录');
  drawer.style.setProperty('--prd-git-left', 'var(--axhub-export-page-width, 0px)');
  drawer.innerHTML = '<header class="prd-git-header"><button type="button" data-prd-git-back hidden aria-label="返回版本列表" title="返回版本列表"></button>'
    + '<h2>版本记录</h2><button type="button" data-prd-git-marks hidden aria-pressed="true" title="隐藏变更标记"></button>'
    + '<button type="button" data-prd-git-close aria-label="收起版本记录" title="收起版本记录"></button></header><div data-prd-git-content>' + data.history + '</div>';
  const back = drawer.querySelector<HTMLButtonElement>('[data-prd-git-back]')!;
  const close = drawer.querySelector<HTMLButtonElement>('[data-prd-git-close]')!;
  const marksToggle = drawer.querySelector<HTMLButtonElement>('[data-prd-git-marks]')!;
  const heading = drawer.querySelector('header h2')!;
  const icons = [
    '<path d="m14 6-6 6 6 6"/>',
    '<path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.5"/><path data-prd-git-marks-off d="m3 3 18 18"/>',
    '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16m7-11-3 3 3 3"/>',
  ];
  for (const [index, button] of [back, marksToggle, close].entries()) {
    if (button !== marksToggle) button.className = 'we-runtime-prop-panel__header-action ant-btn ant-btn-text ant-btn-sm';
    button.innerHTML = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">'
      + icons[index] + '</svg>';
  }
  marksToggle.append('变更标记');
  let listScroll = 0;
  const style = document.createElement('style');
  style.textContent = data.css;
  let marksVisible = true;
  const template = document.createElement('template');
  const hydrate = (mark: Omit<PrdGitOfflineMark, 'kind' | 'id'>) => ({
    ...mark, contents: mark.contents.map((html) => {
      template.innerHTML = html;
      template.content.querySelectorAll('br').forEach((lineBreak) => lineBreak.replaceWith(' '));
      return normalizeText(template.content.textContent);
    }),
  });
  const versions = data.versions.map(({ number, pages, removals }) => ({
    number,
    pages: new Map(Object.entries(pages).map(([id, marks]) => [id, marks.map((mark) => ({ ...mark, ...hydrate(mark) }))])),
    removals: new Map(Object.entries(removals ?? {}).map(([id, items]) => [id, items.map((item) => ({
      ...item, anchor: 'block' in item.anchor ? { ...item.anchor, block: hydrate(item.anchor.block) } : item.anchor,
    }))])),
  }));
  let root: ShadowRoot | undefined;
  let directory: Element | null = null;
  let pageIdOf: (id: string) => string;
  let selected: HTMLDetailsElement | undefined;
  let marked = new Map<Element, Element>();
  let pending: { pageId: string; id: string; href: string; unlocated: boolean } | undefined;
  let targeted: Element | undefined;
  let addedTabIndex = false;
  let removal: Element | undefined;
  let notice: HTMLElement | undefined;
  let targetedArticle: Element | undefined;
  let displayedArticle: Element | undefined;
  let displayedPageId = '';

  function clearTarget() {
    targeted?.removeAttribute('data-prd-git-targeted');
    if (addedTabIndex) targeted?.removeAttribute('tabindex');
    targeted = undefined;
    targetedArticle = undefined;
    removal?.remove();
    removal = undefined;
    notice?.remove();
    notice = undefined;
    pending = undefined;
  }

  function focusTarget(target: Element, article: Element) {
    pending = undefined;
    targeted = target;
    targetedArticle = article;
    target.setAttribute('data-prd-git-targeted', '');
    if (target instanceof HTMLElement) {
      addedTabIndex = !target.hasAttribute('tabindex');
      if (addedTabIndex) target.setAttribute('tabindex', '-1');
      target.focus({ preventScroll: true });
    }
    target.scrollIntoView({ block: 'center' });
  }

  function showLocationNotice(article: Element) {
    notice = document.createElement('p');
    notice.setAttribute('data-prd-git-unlocated', '');
    notice.textContent = '本包当前 PRD 中无法定位到具体内容。';
    article.prepend(notice);
    focusTarget(notice, article);
  }

  function findMarkedBlock(markdown: Element, mark: Omit<PrdGitOfflineMark, 'kind' | 'id'>) {
    const matches = [...markdown.querySelectorAll(mark.selector)].filter((node) => {
      if (node === removal) return false;
      const contents = node instanceof HTMLTableRowElement ? [...node.cells].map(elementText)
        : node instanceof HTMLOListElement ? [String(node.start)] : [elementText(node)];
      return contents.length === mark.contents.length && contents.every((text, index) => text === mark.contents[index]);
    });
    if (matches.length !== mark.count) return;
    const match = matches[mark.occurrence];
    return match instanceof HTMLOListElement ? match.firstElementChild : match;
  }

  function showRemoval(markdown: Element | null, article: Element, text: string, after: boolean, beside?: Element | null) {
    const marker = document.createElement(beside instanceof HTMLTableRowElement ? 'tr'
      : beside instanceof HTMLLIElement ? 'li' : 'div');
    const content = marker instanceof HTMLTableRowElement ? marker.insertCell() : marker;
    if (content instanceof HTMLTableCellElement && beside instanceof HTMLTableRowElement) content.colSpan = beside.cells.length;
    content.setAttribute('data-prd-git-removal', '');
    content.textContent = '已删除 · ' + text;
    if (beside) beside.insertAdjacentElement(after ? 'afterend' : 'beforebegin', marker);
    else (markdown ?? article).append(marker);
    removal = marker;
    return marker;
  }

  function refreshMarks() {
    const version = selected ? versions[Number(selected.dataset.prdGitRelease) - 1] : undefined;

    const pages = new Set(marksVisible ? [...selected?.querySelectorAll<HTMLElement>('[data-prd-git-page]') ?? []]
      .map((item) => item.dataset.prdGitPage) : []);
    for (const button of directory?.querySelectorAll<HTMLElement>('button[data-directory-node-id]') ?? []) {
      button.toggleAttribute('data-prd-git-badge', pages.has(pageIdOf(button.dataset.directoryNodeId ?? '')));
    }

    const reader = root?.querySelector('.axhub-annotation-directory-reader');
    const article = reader?.querySelector(`[${ARTICLE_ID}]`);
    if (targetedArticle && (targetedArticle !== article || !targeted?.isConnected)) clearTarget();
    const articleId = article?.getAttribute(ARTICLE_ID);
    const pageId = articleId?.startsWith(PAGE_PRD_PREFIX) ? articleId.slice(PAGE_PRD_PREFIX.length) : articleId ? FREE_PRD_PREFIX + articleId : '';
    displayedArticle = article ?? undefined;
    displayedPageId = pageId;
    const markdown = article?.querySelector('.x-markdown');
    const next = new Map<Element, Element>();
    const marks = version?.pages.get(pageId) ?? [];
    let target: Element | undefined;
    for (const mark of marks) {
      const isTarget = pending?.pageId === pageId && mark.id === pending.id;
      if (!marksVisible && !isTarget) continue;
      const row = markdown && findMarkedBlock(markdown, mark);
      if (!row) continue;
      if (isTarget) target = row;
      if (!marksVisible) continue;
      const caption = row instanceof HTMLTableRowElement ? row.cells[row.cells.length - 1] : row;
      if (!caption) continue;
      next.set(row, caption);
      row.setAttribute('data-prd-git-row', mark.kind);
      caption.setAttribute('data-prd-git-caption', `第 ${version!.number} 版 ${prdGitChangeLabels[mark.kind]}`);
    }
    for (const [row, caption] of marked) {
      if (next.has(row)) continue;
      row.removeAttribute('data-prd-git-row');
      caption.removeAttribute('data-prd-git-caption');
    }
    marked = next;

    if (!pending || pending.pageId !== pageId || !article) return;
    if (pending.unlocated) {
      showLocationNotice(article);
      return;
    }
    const deleted = version?.removals.get(pageId)?.find(({ id }) => id === pending?.id);
    if (deleted) {
      const { anchor } = deleted;
      if ('block' in anchor) {
        const beside = markdown && findMarkedBlock(markdown, anchor.block);
        if (beside) target = showRemoval(markdown, article, deleted.text, anchor.after, beside);
      } else target = showRemoval(markdown, article, deleted.text, false);
    }
    if (target) focusTarget(target, article);
  }

  function exitReview() {
    clearTarget();
    if (selected) selected.open = false;
    selected = undefined;
    drawer.removeAttribute('data-prd-git-detail');
    back.hidden = true;
    marksToggle.hidden = true;
    heading.textContent = '版本记录';
    refreshMarks();
  }

  function showDrawer(open: boolean) {
    drawer.hidden = !open;
    opener.setAttribute('aria-expanded', String(open));
    if (open) (selected ? back : close).focus({ preventScroll: true });
  }

  marksToggle.addEventListener('click', () => {
    marksVisible = !marksVisible;
    marksToggle.setAttribute('aria-pressed', String(marksVisible));
    marksToggle.title = marksVisible ? '隐藏变更标记' : '显示变更标记';
    if (!marksVisible) clearTarget();
    refreshMarks();
  });
  opener.addEventListener('click', () => {
    if (!drawer.hidden) exitReview();
    showDrawer(drawer.hidden);
  });
  drawer.addEventListener('click', (event) => {
    const button = (event.target as Element).closest('button, a[data-prd-git-route], a[data-prd-git-prd]');
    if (button?.hasAttribute('data-prd-git-close')) {
      exitReview();
      showDrawer(false);
      opener.focus();
    }
    if (button === back) {
      const card = selected?.querySelector('summary');
      exitReview();
      drawer.scrollTop = listScroll;
      card?.focus({ preventScroll: true });
    }
    const pageId = button?.closest<HTMLElement>('[data-prd-git-page]')?.dataset.prdGitPage;
    if (!pageId || !(button instanceof HTMLAnchorElement) || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    if (button.hasAttribute('data-prd-git-route')) {
      event.preventDefault();
      clearTarget();
      showDrawer(false);
      opener.focus();
      navigate(pageId);
    } else if (button.hasAttribute('data-prd-git-prd') && openPrd(pageId)) {
      event.preventDefault();
      clearTarget();
      showDrawer(false);
      opener.focus();
      const id = button.dataset.prdGitChange;
      if (id) {
        const jump = { pageId, id, href: button.href, unlocated: button.hasAttribute('data-prd-git-unlocated-jump') };
        pending = jump;
        window.setTimeout(() => {
          if (pending !== jump) return;
          if (displayedArticle && displayedPageId === jump.pageId) {
            showLocationNotice(displayedArticle);
            return;
          }
          clearTarget();
          window.location.href = jump.href;
        }, 1800);
        refreshMarks();
      }
    }
  });
  drawer.addEventListener('toggle', (event) => {
    const details = event.target as HTMLDetailsElement;
    if (!details.hasAttribute('data-prd-git-release')) return;
    if (details.open) {
      if (selected !== details) clearTarget();
      if (!selected) listScroll = drawer.scrollTop;
      selected = details;
      drawer.setAttribute('data-prd-git-detail', '');
      heading.textContent = '第 ' + details.dataset.prdGitRelease + ' 版';
      back.hidden = false;
      marksToggle.hidden = false;
      drawer.scrollTop = 0;
      back.focus({ preventScroll: true });
      for (const other of drawer.querySelectorAll<HTMLDetailsElement>('details[data-prd-git-release][open]')) {
        if (other !== details) other.open = false;
      }
    } else if (selected === details) {
      exitReview();
    }
    refreshMarks();
  }, true);

  return {
    sync(nextRoot: ShadowRoot, panel: string, getPageId: (id: string) => string) {
      root = nextRoot;
      directory = root.querySelector(panel);
      pageIdOf = getPageId;
      if (!directory && !drawer.hidden) showDrawer(false);
      if (style.parentNode !== root) root.append(style);
      if (drawer.parentNode !== root) root.append(drawer);
      if (directory && opener.parentNode !== directory) {
        opener.setAttribute('aria-expanded', String(!drawer.hidden));
        directory.prepend(opener);
      }
      refreshMarks();
    },
  };
}
