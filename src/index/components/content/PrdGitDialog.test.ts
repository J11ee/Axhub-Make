import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, expect, it, vi } from 'vitest';
import PrdGitDialog from './PrdGitDialog';

vi.mock('../PrototypeHistoryDialog', () => ({ PrototypeHistoryDialog: () => null }));

vi.mock('@/components/ui/dialog', () => {
  const part = ({ children }: React.PropsWithChildren) => children;
  const dialog = ({ open, children }: React.PropsWithChildren<{ open: boolean }>) => open ? children : null;
  return { Dialog: dialog, DialogContent: part, DialogHeader: part, DialogFooter: part, DialogTitle: part, DialogDescription: part };
});

afterEach(() => vi.unstubAllGlobals());

const directDraft = { id: 'direct-draft', first: true, commitHash: 'abc', files: [], changes: [], needsSummary: false, prompt: '', releases: [] };

async function openExport(fetcher: typeof fetch) {
  const assign = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  vi.stubGlobal('window', { location: { origin: 'http://localhost', assign } });
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(React.createElement(PrdGitDialog, {
      projectId: 'test', targetPath: 'prototypes/test', mode: { kind: 'export', includeSource: true },
      onClose: vi.fn(), pageHref: () => '',
    }));
  });
  const findButton = (label: string) => renderer.root.findAllByType('button').find((item) => item.children.includes(label));
  const directButton = () => findButton('直接导出');
  const recordButton = () => findButton('添加版本记录');
  const submitSummaryButton = () => findButton('登记版本并导出');
  const backButton = () => findButton('返回直接导出');
  const retryButton = () => findButton('重新读取差异');
  return { renderer, assign, directButton, recordButton, submitSummaryButton, backButton, retryButton, findButton };
}

function query(url: string) {
  return new URL(url, 'http://localhost').searchParams;
}

it('defaults to direct publication and downloads using the returned package ID', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(directDraft))
    .mockResolvedValueOnce(Response.json({ id: 'zip', releases: [] }));
  const { renderer, assign, directButton, recordButton } = await openExport(fetcher);
  expect(query(fetcher.mock.calls[0][0]).get('mode')).toBe('direct');
  expect(renderer.root.findByType('dd').children).toEqual(['abc']);
  expect(renderer.root.findAllByType('textarea')).toHaveLength(0);
  expect(directButton()?.props.disabled).toBe(false);
  expect(recordButton()?.props.disabled).toBe(false);

  await act(async () => { directButton()!.props.onClick(); });
  const publish = query(fetcher.mock.calls[1][0]);
  expect(publish.get('mode')).toBe('direct');
  expect(publish.get('id')).toBe('direct-draft');
  expect(publish.get('includeSource')).toBe('1');
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({ id: 'direct-draft' });
  expect(assign).toHaveBeenCalledOnce();
  expect(query(assign.mock.calls[0][0]).get('id')).toBe('zip');
  expect(directButton()).toBeUndefined();
  await act(async () => renderer.unmount());
});

it('opens secondary dialog, requests summary draft only then, and requires record ID and summary before publish', async () => {
  const draft = { ...directDraft, id: 'summary-draft', initialBaseline: 'empty', needsSummary: true, prompt: '生成记录' };
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(directDraft))
    .mockResolvedValueOnce(Response.json(draft))
    .mockResolvedValueOnce(Response.json({ id: 'zip', releases: [] }));
  const { renderer, assign, recordButton, submitSummaryButton } = await openExport(fetcher);

  // 初次进入只有 1 次 fetch (direct prepare)，且没有发起 summary 请求
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(query(fetcher.mock.calls[0][0]).get('mode')).toBe('direct');

  // 点击“添加版本记录”打开二级弹窗
  await act(async () => { recordButton()!.props.onClick(); });
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(query(fetcher.mock.calls[1][0]).get('mode')).toBe('summary');
  expect(renderer.root.findAllByType('dd').flatMap(({ children }) => children)).toContain('空状态');

  // 二级弹窗中，提交按钮初始为 disabled
  expect(submitSummaryButton()?.props.disabled).toBe(true);

  // 输入摘要后仍 disabled
  await act(async () => renderer.root.findByType('textarea').props.onChange({ target: { value: ' 本次发布 ' } }));
  expect(submitSummaryButton()?.props.disabled).toBe(true);

  // 输入记录文件 ID 后变为 enabled
  await act(async () => renderer.root.findByProps({ placeholder: '粘贴本地智能体返回的文件 ID' }).props.onChange({ target: { value: ' record-id ' } }));
  expect(submitSummaryButton()?.props.disabled).toBe(false);

  // 点击“登记版本并导出”
  await act(async () => { submitSummaryButton()!.props.onClick(); });
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(query(fetcher.mock.calls[2][0]).get('mode')).toBe('summary');
  expect(JSON.parse(fetcher.mock.calls[2][1].body)).toEqual({ id: 'summary-draft', recordId: 'record-id', summary: '本次发布' });
  expect(assign).toHaveBeenCalledOnce();
  expect(submitSummaryButton()).toBeUndefined();
  expect(renderer.root.findByProps({ role: 'status' }).children).toEqual(['已登记版本，正在下载交付包']);
  await act(async () => renderer.unmount());
});

it('allows direct export after returning from a summary with no changes', async () => {
  const summaryDraft = { ...directDraft, id: 'summary-draft', commitHash: 'xyz', first: false, previousCommitHash: 'last-recorded',
    comparisonCommitHash: 'last-recorded', releases: [{ commitHash: 'last-recorded' }], noChanges: true };
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(directDraft))
    .mockResolvedValueOnce(Response.json(summaryDraft))
    .mockResolvedValueOnce(Response.json({ error: 'Git 提交或发布基线已变更，请重新读取差异并确认。' }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ ...directDraft, id: 'fresh-direct', commitHash: 'xyz' }))
    .mockResolvedValueOnce(Response.json({ id: 'zip' }));
  const { renderer, recordButton, backButton, directButton, submitSummaryButton, retryButton, assign } = await openExport(fetcher);

  // 点击打开二级
  await act(async () => { recordButton()!.props.onClick(); });
  expect(query(fetcher.mock.calls[1][0]).get('mode')).toBe('summary');
  expect(renderer.root.findAllByType('dd').flatMap(({ children }) => children)).toContain('上次正式发布 · last-recorded');

  // 无变化时提示当前原型没有可发布的变更，隐藏提交表单
  expect(renderer.root.findAllByType('p').some(({ children }) => children.includes('当前原型没有可发布的变更'))).toBe(true);
  expect(submitSummaryButton()).toBeUndefined();

  // 点击返回直接导出
  await act(async () => { backButton()!.props.onClick(); });
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(directButton()?.props.disabled).toBe(false);
  await act(async () => { directButton()!.props.onClick(); });
  expect(query(fetcher.mock.calls[2][0]).get('id')).toBe('direct-draft');
  expect(directButton()?.props.disabled).toBe(true);
  await act(async () => { retryButton()!.props.onClick(); });
  expect(query(fetcher.mock.calls[3][0]).get('mode')).toBe('direct');
  await act(async () => { directButton()!.props.onClick(); });
  expect(query(fetcher.mock.calls[4][0]).get('id')).toBe('fresh-direct');
  expect(assign).toHaveBeenCalledOnce();
  await act(async () => renderer.unmount());
});

it('reads a new summary draft after a preparation error', async () => {
  const draft = { ...directDraft, id: 'summary-draft', needsSummary: true, prompt: '提示词' };
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json(directDraft))
    // 模拟二级 prepare 抛出 409 失效
    .mockResolvedValueOnce({
      ok: false,
      status: 409,
      json: async () => ({ error: 'Git 提交已变动，请重新读取' }),
    })
    // 重新读取成功
    .mockResolvedValueOnce(Response.json(draft));

  const { renderer, recordButton, retryButton } = await openExport(fetcher);

  // 打开二级触发失败
  await act(async () => { recordButton()!.props.onClick(); });
  expect(renderer.root.findAllByType('p').some((el) => el.children.includes('Git 提交已变动，请重新读取'))).toBe(true);
  expect(renderer.root.findAllByType('p').some((el) => el.children.includes('当前差异已失效，重读将清空已输入的 ID 与摘要并作废旧提示词。'))).toBe(true);
  expect(retryButton()?.props.disabled).toBe(false);

  // 点击重新读取差异
  await act(async () => { retryButton()!.props.onClick(); });
  expect(query(fetcher.mock.calls[2][0]).get('mode')).toBe('summary');
  expect(renderer.root.findByType('textarea')).toBeDefined();

  await act(async () => renderer.unmount());
});

it('keeps the draft path in collapsed details and reports clipboard success', async () => {
  const draft = { ...directDraft, id: 'summary-draft', needsSummary: true, prompt: 'AI摘要提示词', recordPath: 'drafts/current/summary.json' };
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });

  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json(directDraft))
    .mockResolvedValueOnce(Response.json(draft));

  const { renderer, recordButton, findButton } = await openExport(fetcher);
  await act(async () => { recordButton()!.props.onClick(); });

  const copyButton = findButton('复制摘要提示词');
  expect(copyButton).toBeDefined();
  const details = renderer.root.findByType('details');
  expect(details.props.open).toBeUndefined();
  expect(details.findByType('code').children).toEqual([draft.recordPath]);

  await act(async () => { copyButton!.props.onClick(); });
  expect(writeText).toHaveBeenCalledWith('AI摘要提示词');
  expect(renderer.root.findByProps({ role: 'status' }).children).toEqual(['已复制提示词']);

  await act(async () => renderer.unmount());
});


it('uses the selected first base and requires confirmation before advancing with no release', async () => {
  const row = { hash: 'eeefa8c', message: '整理', record: false };
  const draft = { ...directDraft, id: 'scope', bases: [row], commits: [row], noChanges: true, canAdvance: true };
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(directDraft))
    .mockResolvedValueOnce(Response.json(draft)).mockResolvedValueOnce(Response.json({ ...draft, commits: [] }))
    .mockResolvedValueOnce(Response.json({ commitHash: 'abc' }));
  const { renderer, recordButton, findButton, assign } = await openExport(fetcher);
  await act(async () => { recordButton()!.props.onClick(); });
  await act(async () => { renderer.root.findByType('select').props.onChange({ target: { value: row.hash } }); });
  expect(query(fetcher.mock.calls[2][0]).get('base')).toBe(row.hash);
  await act(async () => { findButton('仅更新比较起点')!.props.onClick(); });
  expect(fetcher).toHaveBeenCalledTimes(3);
  await act(async () => { findButton('确认更新比较起点')!.props.onClick(); });
  expect(query(fetcher.mock.calls[3][0]).get('action')).toBe('advance');
  expect(query(fetcher.mock.calls[3][0]).get('base')).toBe(row.hash);
  expect(assign).not.toHaveBeenCalled();
  await act(async () => renderer.unmount());
});
