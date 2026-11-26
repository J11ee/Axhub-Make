import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./aiRunClient', () => ({
  runAiText: vi.fn(async () => ({
    output: '更新首页原型交互\n\n变更内容：\n- 优化筛选交互',
    runId: 'git-commit-message-test',
    threadId: 'git-commit-message-test',
  })),
}));

import { runAiText } from './aiRunClient';
import {
  buildGitCommitClipboardPrompt,
  buildGitCommitMessagePrompt,
  generateGitCommitMessage,
} from './gitCommitMessageGeneration';

describe('git commit message generation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('builds a non-interactive AI prompt from version status summary', () => {
    const prompt = buildGitCommitMessagePrompt({
      projectId: 'project-b',
      scope: 'prototype',
      targetName: '首页原型',
      targetPath: 'prototypes/home',
      currentMessage: '首页改版',
      status: {
        available: true,
        gitAvailable: true,
        isGitRepo: true,
        hasCommits: true,
        currentBranch: 'main',
        hasChanges: true,
        changedFilesCount: 2,
        changeSummary: {
          totalFiles: 2,
          groups: [
            {
              key: 'prototypes',
              label: '原型',
              fileCount: 2,
              items: [
                { id: 'home', name: '首页原型', fileCount: 2 },
              ],
            },
          ],
        },
      },
    });

    expect(prompt).toContain('这是一次性的非交互式版本记录生成任务');
    expect(prompt).toContain('只返回版本记录正文');
    expect(prompt).toContain('第一行作为版本标题');
    expect(prompt).toContain('随后输出“变更内容：”');
    expect(prompt).toContain('变更内容最多 3 条');
    expect(prompt).toContain('需要归纳总结');
    expect(prompt).toContain('不要输出“回归关注”');
    expect(prompt).toContain('目标范围：当前原型');
    expect(prompt).toContain('目标名称：首页原型');
    expect(prompt).toContain('目标路径：prototypes/home');
    expect(prompt).toContain('当前分支：main');
    expect(prompt).toContain('未提交变更文件数：2');
    expect(prompt).toContain('- 原型：首页原型（2 个文件）');
    expect(prompt).toContain('用户已有输入：');
    expect(prompt).toContain('首页改版');
    expect(prompt).not.toContain('```');
    expect(prompt).not.toContain('diff');
  });

  it('asks the local agent to inspect source changes within the resolved prototype path', () => {
    const projectRoot = String.raw`E:\AI\项目\DCOP`;
    const prompt = buildGitCommitClipboardPrompt({
      scope: 'prototype',
      targetName: '茂名公文办理（Antigravity生成）',
      currentMessage: '补齐审批流',
      status: {
        available: true,
        projectRoot,
        gitScopePath: 'src/prototypes/maoming-document-antigravity',
        changeSummary: { totalFiles: 19, groups: [] },
      },
    });

    expect(prompt).toContain('为「茂名公文办理（Antigravity生成）」生成');
    expect(prompt).toContain(`仓库根目录：${projectRoot}`);
    expect(prompt).toContain('仓库内的检查范围：src/prototypes/maoming-document-antigravity');
    expect(prompt).toContain('补齐审批流');
    expect(prompt).toContain('只读检查');
    expect(prompt).toContain('将 <检查范围> 替换成上面的仓库内路径');
    expect(prompt).toContain('git status --short --untracked-files=all -- <检查范围>');
    expect(prompt).toContain('`git diff --cached -- <检查范围>` 和 `git diff -- <检查范围>`');
    expect(prompt).toContain('对 Git 尚未跟踪的新文件，直接读取相关源码和需求文档');
    expect(prompt).toContain('.page-prds.json（页面 ID 到 PRD 文件的绑定）');
    expect(prompt).toContain('根据 annotation-source.json 的文档目录及 Markdown 路径识别自由需求 PRD');
    expect(prompt).toContain('直接比较两类 PRD 在 HEAD 和本次待提交状态下的可见文本');
    expect(prompt).toContain('新增或删除的文档以空文本作为缺失的一侧');
    expect(prompt).toContain('忽略字体、字号、字色、高光、加粗、标题样式、空行、换行及段落拆合等纯排版差异');
    expect(prompt).toContain('文本相同则省略该 PRD；样式和文本同时变化时只写实际新增、修改或删除的文字');
    expect(prompt).toContain('标题、占位项和表格单元格的文字也要比较');
    expect(prompt).toContain('所有有变更的原型页面都要覆盖，包括视觉样式、布局、文案、功能和交互的变化');
    expect(prompt).toContain('Git 状态与提交范围继续以 Git 为准');
    expect(prompt).toContain('先写有原型页面改动的组，再写仅有页面需求 PRD 改动的组');
    expect(prompt).toContain('同一页的两类改动放在同一条，先标「原型页面」，紧接着标「页面需求 PRD」，再写下一页');
    expect(prompt).toContain('只有一类改动时，仅标出实际改动的类型');
    expect(prompt).toContain('自由需求 PRD 按文档名称另列');
    expect(prompt).toContain('默认最多 3 条');
    expect(prompt).toContain('跨多个独立页面或模块，且 3 条无法覆盖主要变更，就按页面或模块展开');
    expect(prompt).toContain('不要因条数限制漏掉变更的原型页面或两类 PRD 的实际文本变化');
    expect(prompt).toContain('当前原型没有可提交的变更');
    expect(prompt).toContain('如果只有 PRD 排版变更，只输出「Git 有变更，本次无需生成摘要」');
    expect(prompt).toContain('无法核实的原因');
    expect(prompt).not.toContain('19 个文件');
  });

  it('uses the whole repository in project scope and requires a verified prototype path in prototype scope', () => {
    const status = {
      available: true,
      projectRoot: String.raw`E:\AI\项目\DCOP`,
      changeSummary: { totalFiles: 0, groups: [] },
    };
    const prompt = buildGitCommitClipboardPrompt({ scope: 'workspace', status });

    expect(prompt).toContain('仓库内的检查范围：.（整个仓库）');
    expect(prompt).toContain('每个页面或模块用一条概括主要改动');
    expect(prompt).toContain('整个项目没有可提交的变更');
    expect(() => buildGitCommitClipboardPrompt({ scope: 'prototype', status }))
      .toThrow('无法确认原型的 Git 源码路径');
    expect(() => buildGitCommitClipboardPrompt({ scope: 'workspace', status: null }))
      .toThrow('无法确认 Git 仓库根目录');
  });

  it('submits one direct AI run and returns a trimmed multi-line version note', async () => {
    vi.mocked(runAiText).mockResolvedValueOnce({
      output: '\n\n更新首页原型交互\n\n变更内容：\n- 优化筛选交互\n- 调整状态展示\n\n',
      runId: 'git-commit-message-run',
      threadId: 'git-commit-message-run',
    });

    const result = await generateGitCommitMessage({
      projectId: 'project-b',
      scope: 'workspace',
      currentMessage: '',
      status: {
        available: true,
        gitAvailable: true,
        isGitRepo: true,
        hasCommits: true,
        hasChanges: true,
        changedFilesCount: 1,
        changeSummary: {
          totalFiles: 1,
          groups: [
            {
              key: 'resources',
              label: '资源',
              fileCount: 1,
              items: [
                { id: 'prd', name: '需求文档', fileCount: 1 },
              ],
            },
          ],
        },
      },
    });

    expect(result).toBe('更新首页原型交互\n\n变更内容：\n- 优化筛选交互\n- 调整状态展示');
    expect(runAiText).toHaveBeenCalledWith(expect.objectContaining({
      scene: 'direct',
      conversationStorePath: undefined,
      contextBundle: null,
      context: undefined,
    }));
    expect(vi.mocked(runAiText).mock.calls[0]?.[0].runId).toMatch(/^git-commit-message-/);
    expect(vi.mocked(runAiText).mock.calls[0]?.[0]).not.toHaveProperty('projectId', 'git-commit-message');
  });

  it('rejects empty AI output', async () => {
    vi.mocked(runAiText).mockResolvedValueOnce({
      output: '   ',
      runId: 'git-commit-message-run',
      threadId: 'git-commit-message-run',
    });

    await expect(generateGitCommitMessage({
      projectId: 'project-b',
      scope: 'workspace',
      status: null,
    })).rejects.toThrow('AI 生成版本记录为空');
  });
});
