import type { GitWorkspaceChangeGroup, GitWorkspaceStatusResponse } from '../../services/api';
import { runAiText } from './aiRunClient';

export interface GitCommitMessageGenerationOptions {
  projectId: string;
  scope: 'workspace' | 'prototype';
  status: GitWorkspaceStatusResponse | null;
  targetName?: string;
  targetPath?: string;
  currentMessage?: string;
}

function createGitCommitMessageRunId(): string {
  const timePart = Date.now().toString(36);
  const randomPart = Math.random().toString(36).slice(2, 8);
  return `git-commit-message-${timePart}-${randomPart}`;
}

function getScopeLabel(scope: GitCommitMessageGenerationOptions['scope']): string {
  return scope === 'prototype' ? '当前原型' : '整个项目';
}

function describeChangeGroup(group: GitWorkspaceChangeGroup): string {
  if (!group.items.length) {
    return `- ${group.label}：${group.fileCount} 个文件`;
  }
  const items = group.items
    .slice(0, 6)
    .map((item) => `${item.name}（${item.fileCount} 个文件）`)
    .join('、');
  const suffix = group.items.length > 6 ? `，另有 ${group.items.length - 6} 项` : '';
  return `- ${group.label}：${items}${suffix}`;
}

function describeChanges(status: GitWorkspaceStatusResponse | null): string {
  const groups = status?.changeSummary?.groups || [];
  if (!groups.length) return '无结构化变更摘要';
  return groups.map(describeChangeGroup).join('\n');
}

function normalizeVersionNote(value: string): string {
  return value.trim();
}

export function buildGitCommitMessagePrompt(options: GitCommitMessageGenerationOptions): string {
  const status = options.status;
  const targetName = String(options.targetName || '').trim();
  const targetPath = String(options.targetPath || '').trim();
  const currentMessage = String(options.currentMessage || '').trim();

  return [
    '这是一次性的非交互式版本记录生成任务。',
    '你不能与用户继续交互，不要追问用户，不要请求用户补充信息。',
    '只返回版本记录正文，不要返回 Markdown 包裹、额外标题、解释或前后缀。',
    '输出格式必须是：第一行作为版本标题；空一行；随后输出“变更内容：”；再用短条目列出重点变更。',
    '变更内容最多 3 条，需要归纳总结，合并相近内容，不要逐文件罗列。',
    '不要输出“回归关注”，不要输出发布说明、风险项或测试建议。',
    '',
    '你的目标：根据当前 Git 变更摘要生成一条准确、克制、可直接用于提交的版本记录。',
    '',
    '当前上下文：',
    `- 目标范围：${getScopeLabel(options.scope)}`,
    `- 目标名称：${targetName || '未指定'}`,
    `- 目标路径：${targetPath || '未指定'}`,
    `- 当前分支：${status?.currentBranch || '未读取'}`,
    `- 未提交变更文件数：${status?.changedFilesCount ?? status?.changeSummary?.totalFiles ?? 0}`,
    '',
    '结构化变更摘要：',
    describeChanges(status),
    '',
    '用户已有输入：',
    currentMessage || '无',
    '',
    '请输出可直接放入提交输入框的版本记录。',
  ].join('\n');
}

export function buildGitCommitClipboardPrompt(
  options: Pick<GitCommitMessageGenerationOptions, 'scope' | 'status' | 'targetName' | 'currentMessage'>,
): string {
  const projectRoot = options.status?.projectRoot?.trim();
  if (!projectRoot) throw new Error('无法确认 Git 仓库根目录，请刷新版本状态后重试');

  const isPrototype = options.scope === 'prototype';
  const scopePath = isPrototype ? options.status?.gitScopePath?.trim() : '.';
  if (!scopePath) throw new Error('无法确认原型的 Git 源码路径，请刷新版本状态后重试');

  const targetName = isPrototype ? options.targetName?.trim() : '';
  const target = targetName ? `「${targetName}」` : getScopeLabel(options.scope);
  const currentMessage = options.currentMessage?.trim();

  return [
    `请根据当前 Git 变更（包含原型页面、页面需求 PRD 和自由需求 PRD），为${target}生成一条可直接粘贴到 Axhub Make 提交输入框的 Git 版本记录。`,
    '',
    `仓库根目录：${projectRoot}`,
    `仓库内的检查范围：${scopePath}${isPrototype ? '' : '（整个仓库）'}`,
    ...(currentMessage ? ['', '用户已有提交说明，仅供参考，以实际变更为准：', currentMessage] : []),
    '',
    '先只读检查实际变更，再写摘要。在仓库根目录执行以下 Git 命令，并将 <检查范围> 替换成上面的仓库内路径，作为一个参数传入。',
    '',
    '1. 运行 `git status --short --untracked-files=all -- <检查范围>`，确认哪些文件新增、修改或删除。',
    '2. 运行 `git diff --cached -- <检查范围>` 和 `git diff -- <检查范围>`，查看暂存和未暂存的差异。若同一文件两边都有改动，以当前工作区内容为准，归纳本次提交最终会带入的变化。',
    '3. 对 Git 尚未跟踪的新文件，直接读取相关源码和需求文档。如果整个原型都是新增的，根据原型入口、页面路由和主要组件概括新增的页面和交互，并归纳随原型新增的页面需求。',
    '4. 根据原型入口、页面路由和 .page-prds.json（页面 ID 到 PRD 文件的绑定）确定变更所属页面。根据 annotation-source.json 的文档目录及 Markdown 路径识别自由需求 PRD。仅归纳检查范围内的变更。',
    '5. 直接比较两类 PRD 在 HEAD 和本次待提交状态下的可见文本，新增或删除的文档以空文本作为缺失的一侧。去除仅用于显示的 Markdown 或 HTML 标记，忽略字体、字号、字色、高光、加粗、标题样式、空行、换行及段落拆合等纯排版差异，保留文字原有顺序。文本相同则省略该 PRD；样式和文本同时变化时只写实际新增、修改或删除的文字，标题、占位项和表格单元格的文字也要比较。不要根据文件差异或源码推断 PRD 内容。',
    '6. 所有有变更的原型页面都要覆盖，包括视觉样式、布局、文案、功能和交互的变化。共用组件影响多个页面时可合并说明并点明受影响页面。PRD 的排版省略规则仅用于摘要，Git 状态与提交范围继续以 Git 为准。',
    '',
    '只输出提交记录正文。第一行是简短标题，空一行后写「变更内容：」，下面用 `- ` 列出变更要点。不要加代码块、操作过程或发布建议。',
    '按页面归组，先写有原型页面改动的组，再写仅有页面需求 PRD 改动的组。同一页的两类改动放在同一条，先标「原型页面」，紧接着标「页面需求 PRD」，再写下一页。只有一类改动时，仅标出实际改动的类型。自由需求 PRD 按文档名称另列。无法确认归属的改动根据实际影响单独归纳，不猜测页面。',
    '同页两类改动的写法：- 页面名称：**原型页面**：概括页面改动。**页面需求 PRD**：写明文档实际改动。',
    '默认最多 3 条。如果这次提交跨多个独立页面或模块，且 3 条无法覆盖主要变更，就按页面或模块展开，每个页面或模块用一条概括主要改动。不要因条数限制漏掉变更的原型页面或两类 PRD 的实际文本变化。',
    '',
    `如果该范围没有变更，只输出「${getScopeLabel(options.scope)}没有可提交的变更」。如果只有 PRD 排版变更，只输出「Git 有变更，本次无需生成摘要」。如果无法读取仓库或源码，只说明无法核实的原因。`,
  ].join('\n');
}

export async function generateGitCommitMessage(options: GitCommitMessageGenerationOptions): Promise<string> {
  const runId = createGitCommitMessageRunId();
  const result = await runAiText({
    projectId: options.projectId,
    scene: 'direct',
    prompt: buildGitCommitMessagePrompt(options),
    runId,
    threadId: runId,
    conversationStorePath: undefined,
    contextBundle: null,
    context: undefined,
    targetPath: options.targetPath || undefined,
  });

  const message = normalizeVersionNote(result.output);
  if (!message) {
    throw new Error('AI 生成版本记录为空');
  }
  return message;
}
