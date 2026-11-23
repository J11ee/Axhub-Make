type PrdGitWindow = Window & { __AXHUB_PRD_GIT__?: { history: string; css: string } };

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
  drawer.innerHTML = '<button type="button" data-prd-git-close>关闭版本记录</button><h2>版本记录</h2>' + data.history;
  const style = document.createElement('style');
  style.textContent = data.css;
  let directory: Element | null = null;
  let pageIdOf: (id: string) => string;

  function refreshBadges() {
    const pages = new Set([...drawer.querySelectorAll<HTMLElement>('details[data-prd-git-release][open] [data-prd-git-page]')]
      .map((item) => item.dataset.prdGitPage));
    for (const button of directory?.querySelectorAll<HTMLElement>('button[data-directory-node-id]') ?? []) {
      button.toggleAttribute('data-prd-git-badge', !drawer.hidden && pages.has(pageIdOf(button.dataset.directoryNodeId ?? '')));
    }
  }

  opener.addEventListener('click', () => {
    drawer.hidden = !drawer.hidden;
    opener.setAttribute('aria-expanded', String(!drawer.hidden));
    if (!drawer.hidden) drawer.querySelector('button')?.focus();
    refreshBadges();
  });
  drawer.addEventListener('click', (event) => {
    const button = (event.target as Element).closest('button, a[data-prd-git-route], a[data-prd-git-prd]');
    if (button?.hasAttribute('data-prd-git-close')) {
      opener.click();
      opener.focus();
    }
    const pageId = button?.closest<HTMLElement>('[data-prd-git-page]')?.dataset.prdGitPage;
    if (!pageId || !(button instanceof HTMLAnchorElement) || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    if (button.hasAttribute('data-prd-git-route')) {
      event.preventDefault();
      opener.click();
      opener.focus();
      navigate(pageId);
    } else if (button.hasAttribute('data-prd-git-prd') && openPrd(pageId)) {
      event.preventDefault();
      opener.click();
      opener.focus();
    }
  });
  drawer.addEventListener('toggle', (event) => {
    const details = event.target as HTMLDetailsElement;
    if (!details.hasAttribute('data-prd-git-release')) return;
    if (details.open) {
      for (const other of drawer.querySelectorAll<HTMLDetailsElement>('details[data-prd-git-release][open]')) {
        if (other !== details) other.open = false;
      }
    }
    refreshBadges();
  }, true);

  return {
    sync(root: ShadowRoot, panel: string, getPageId: (id: string) => string) {
      directory = root.querySelector(panel);
      pageIdOf = getPageId;
      if (style.parentNode !== root) root.append(style);
      if (drawer.parentNode !== root) root.append(drawer);
      if (directory && opener.parentNode !== directory) {
        opener.setAttribute('aria-expanded', String(!drawer.hidden));
        directory.prepend(opener);
        // The standalone link remains available when the original runtime has no page directory.
        document.querySelector<HTMLElement>('[data-prd-git-fallback]')?.setAttribute('hidden', '');
      }
      refreshBadges();
    },
  };
}
