import { afterEach, expect, it, vi } from 'vitest';
import { PAGE_PRD_CONFIGURE, PAGE_PRD_SOURCE_CHANGED, pagePrdId } from '../common/pagePrd';
import { buildPrototypePageSegments } from '../index/components/sidebar/prototypePageGroups';
import { installPagePrdRuntimeBridge } from './pagePrdRuntime';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('waits for the native viewer and projects the page directory without saved PRDs', async () => {
  vi.useFakeTimers();
  const parent = { postMessage: vi.fn() };
  const replaceSource = vi.fn();
  const openDirectoryArticle = vi.fn();
  const child = Object.assign(new EventTarget(), {
    parent,
    setTimeout,
    __AXHUB_ANNOTATION_RUNTIME__: undefined as { replaceSource: typeof replaceSource; openDirectoryArticle: typeof openDirectoryArticle } | undefined,
  });
  const appendScript = vi.fn();
  const shadowRoot = {
    append: vi.fn(), addEventListener: vi.fn(), querySelector: () => null, querySelectorAll: () => [],
  };
  let onHostMutation: (() => void) | undefined;
  vi.stubGlobal('window', child);
  vi.stubGlobal('document', {
    createElement: () => ({}),
    documentElement: {},
    head: { append: appendScript },
    querySelector: () => child.__AXHUB_ANNOTATION_RUNTIME__ ? { shadowRoot } : null,
  });
  vi.stubGlobal('MutationObserver', class {
    constructor(private callback: () => void) {}
    observe(target: unknown) {
      if (target === document.documentElement) onHostMutation ??= this.callback;
    }
  });
  vi.stubGlobal('ResizeObserver', class {});
  const fetchPagePrds = vi.fn(async () => ({
    ok: true,
    json: async () => ({ pages: {}, source: { data: { pageId: 'sample', nodes: [] } } }),
  }));
  vi.stubGlobal('fetch', fetchPagePrds);
  vi.stubGlobal('location', { hash: '', search: '' });

  const targetPath = 'prototypes/sample';
  const makeOrigin = 'http://localhost:53817';
  installPagePrdRuntimeBridge();
  const config = {
    type: PAGE_PRD_CONFIGURE, projectId: 'test', targetPath, makeOrigin,
    defaultPageId: 'inbox', pages: buildPrototypePageSegments(targetPath, [{ id: 'inbox', title: '收文' }]),
  };
  const configure = (selection?: { id: string; edit: boolean }) => child.dispatchEvent(Object.assign(new Event('message'), {
    origin: makeOrigin,
    source: parent,
    data: { ...config, selection },
  }));
  configure();
  await vi.runAllTimersAsync();
  expect(fetchPagePrds).toHaveBeenCalledTimes(1);
  expect(appendScript).not.toHaveBeenCalled();
  expect(replaceSource).not.toHaveBeenCalled();
  child.__AXHUB_ANNOTATION_RUNTIME__ = { replaceSource, openDirectoryArticle };
  onHostMutation?.();
  await vi.runAllTimersAsync();

  expect(replaceSource).toHaveBeenCalledWith(expect.objectContaining({
    documents: { nodes: expect.arrayContaining([expect.objectContaining({
      children: expect.arrayContaining([expect.objectContaining({ id: pagePrdId('inbox'), markdown: '' })]),
    })]) },
  }));

  configure({ id: pagePrdId('inbox'), edit: true });
  expect(fetchPagePrds).toHaveBeenCalledTimes(1);
  child.dispatchEvent(new Event(PAGE_PRD_SOURCE_CHANGED));
  expect(fetchPagePrds).toHaveBeenCalledTimes(2);
  await vi.runAllTimersAsync();
  expect(openDirectoryArticle).toHaveBeenCalledWith(pagePrdId('inbox'), { readerMode: 'split' });
});
