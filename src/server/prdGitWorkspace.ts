import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveAnnotationMarkdownPath } from '../../client/vite-plugins/annotationSourceMarkdown.ts';
import { FREE_PRD_PREFIX } from '../common/prdGit.ts';
import { execGit } from './managementApi.git.ts';
import { getProjectExportsDir } from './projectCore/paths.ts';
import { createPrototypePagePrdStore } from './prototypePagePrds.ts';

export function prdGitPrototypeDir(projectRoot: string, prototypeId: string): string {
  return path.join(getProjectExportsDir(projectRoot), 'prd-git', prototypeId);
}

export class PrdGitError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export async function requireCleanReleaseHead(root: string, relativePrototype: string, expected?: string, relatedPaths: string[] = []) {
  let head: string;
  let top: string;
  try {
    top = (await execGit(['rev-parse', '--show-toplevel'], root)).stdout.trim();
    head = (await execGit(['rev-parse', '--verify', 'HEAD^{commit}'], root)).stdout.trim();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    if (/not a git repository|needed a single revision/iu.test(detail)) {
      throw new PrdGitError('请在 Make 版本面板初始化 Git 并保存首个版本，再重新读取差异。', 409);
    }
    throw new PrdGitError('暂时无法读取项目 Git，请重新读取差异。 ' + detail, 409);
  }
  if (path.relative(root, top)) throw new PrdGitError('请先为当前项目建立独立的 Git 仓库。', 409);
  const { stdout } = await execGit([
    '--literal-pathspecs', 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--', relativePrototype, ...relatedPaths,
  ], root);
  if (stdout) throw new PrdGitError('当前原型有未提交的变更（含关联的 PRD），请在 Make 版本面板保存对应变更后重新读取差异。', 409);
  if (expected && head !== expected) throw new PrdGitError('当前 Git 提交已变更，请重新读取差异。', 409);
  return head;
}

export async function findInitialPrototypeCommit(root: string, commit: string, relativeEntry: string) {
  const { stdout } = await execGit(['--literal-pathspecs', 'log', '--first-parent', '--reverse', '--no-renames',
    '--diff-filter=A', '--format=%H', commit, '--', relativeEntry.split(path.sep).join('/')], root);
  const initial = stdout.trim().split(/\s+/u)[0];
  if (!initial) throw new PrdGitError('无法找到原型首次入库的 Git 提交，请检查项目历史。', 409);
  return initial;
}

export async function withReleaseWorktree<T>(root: string, commit: string, operation: (checkout: string) => Promise<T>, build = false) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'axhub-release-'));
  const checkout = path.join(temp, 'checkout');
  const modules = path.join(checkout, 'node_modules');
  let linked = false;
  let added = false;
  try {
    await execGit(['worktree', 'add', '--quiet', '--detach', checkout, commit], root);
    added = true;
    const installed = path.join(root, 'node_modules');
    if (build && fs.existsSync(installed) && !fs.existsSync(modules)) {
      fs.symlinkSync(installed, modules, process.platform === 'win32' ? 'junction' : 'dir');
      linked = true;
    }
    return await operation(checkout);
  } finally {
    if (linked) fs.unlinkSync(modules);
    if (added) {
      try {
        await execGit(['worktree', 'remove', '--force', checkout], root);
      } catch (error) {
        // Git can unregister a worktree before Windows releases its directory handle.
        if (process.platform !== 'win32' || !String(error).includes('failed to delete')) throw error;
        const list = await execGit(['worktree', 'list', '--porcelain', '-z'], root);
        if (list.stdout.split('\0').includes('worktree ' + checkout.split(path.sep).join('/'))) {
          await execGit(['worktree', 'remove', '--force', checkout], root);
        }
      }
    }
    await fs.promises.rm(temp, { recursive: true, force: true, maxRetries: 5 });
  }
}

interface DocumentNode {
  id?: string;
  title?: string;
  type?: string;
  markdownPath?: string;
  children?: DocumentNode[];
}

export function readReleaseDocuments(root: string, prototypeDir: string) {
  const pages = createPrototypePagePrdStore(root, prototypeDir).list();
  const records = { ...pages };
  const documentTitles: Record<string, string> = {};
  const boundPaths = new Set(Object.values(pages).map((record) => record.path));
  const annotation = path.join(prototypeDir, 'annotation-source.json');
  const directory: { documents?: { nodes?: DocumentNode[] } } = fs.existsSync(annotation)
    ? JSON.parse(fs.readFileSync(annotation, 'utf8').replace(/^\uFEFF/u, '')) : {};
  function visit(nodes: DocumentNode[]) {
    for (const node of nodes) {
      if (node.type === 'markdown' && node.id && node.markdownPath) {
        const resolved = resolveAnnotationMarkdownPath(root, annotation, node.markdownPath);
        if (resolved.ok && !boundPaths.has(resolved.projectRelativePath)) {
          const id = FREE_PRD_PREFIX + node.id;
          const missing = !fs.existsSync(resolved.absolutePath);
          records[id] = { path: resolved.projectRelativePath, missing, content: missing ? '' : fs.readFileSync(resolved.absolutePath, 'utf8') };
          documentTitles[id] = node.title || node.id;
        }
      }
      if (node.children) visit(node.children);
    }
  }
  visit(directory.documents?.nodes ?? []);
  return { pages, records, documentTitles };
}
