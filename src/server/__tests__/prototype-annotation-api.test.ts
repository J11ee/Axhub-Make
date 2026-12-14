import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  cleanupProjectApiTestRoots,
  createTempRoot,
  registerProject,
  scopeProjectApiUrl,
  setActiveProject,
  startTestServer,
  writeProjectMetadata,
} from './projects-api.helpers';

function writePrototypeProject(projectRoot: string, indexSource = 'export default function Home() { return <main id="hero" />; }\n'): void {
  writeProjectMetadata(projectRoot, {
    resourceWriteTargets: {
      prototypes: { type: 'project-relative-path', path: 'src/prototypes' },
    },
  });
  const prototypeDir = path.join(projectRoot, 'src/prototypes/home');
  fs.mkdirSync(prototypeDir, { recursive: true });
  fs.writeFileSync(path.join(prototypeDir, 'index.tsx'), indexSource, 'utf8');
}

async function startActivatedProjectServer(projectRoot: string): Promise<Awaited<ReturnType<typeof startTestServer>>> {
  const server = await startTestServer(projectRoot);
  const projectId = path.basename(projectRoot);
  await registerProject(server.origin, projectRoot, projectId, projectId);
  await setActiveProject(server.origin, projectId);
  return server;
}

afterEach(() => {
  cleanupProjectApiTestRoots();
});

describe('prototype annotation API', () => {
  it('creates page PRD content on save and associates existing Markdown inside the prototype', async () => {
    const root = createTempRoot('axhub-make-page-prd-');
    writePrototypeProject(root);
    const docs = path.join(root, 'src/prototypes/home/docs');
    fs.mkdirSync(docs, { recursive: true });
    fs.writeFileSync(path.join(docs, 'existing.md'), 'Original Markdown');
    const server = await startActivatedProjectServer(root);
    const endpoint = (pageId?: string) => scopeProjectApiUrl(root,
      `${server.origin}/api/prototype-annotation/page-prd?targetPath=prototypes/home${pageId ? `&pageId=${pageId}` : ''}`);
    const write = (pageId: string, body: object) => fetch(endpoint(pageId), {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    try {
      expect(await (await fetch(endpoint('alpha'))).json()).toEqual({ content: '' });
      expect(fs.existsSync(path.join(docs, 'page-prd'))).toBe(false);
      const created = await write('alpha', { content: '| A |\n| - |\n| B |' });
      expect(created.status).toBe(200);
      const { path: savedPath } = await created.json();
      const existingPath = 'src/prototypes/home/docs/existing.md';
      expect((await write('beta', { documentPath: existingPath })).status).toBe(200);
      expect((await write('gamma', { documentPath: existingPath })).status).toBe(400);
      expect((await write('gamma', { documentPath: '../outside.md' })).status).toBe(400);
      const nativeContentUrl = `${server.origin}/api/projects/${path.basename(root)}/document-content?path=${encodeURIComponent(existingPath)}`;
      const nativeSave = await fetch(nativeContentUrl, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: 'Edited in native editor' }),
      });
      expect(nativeSave.ok).toBe(true);
      expect((await (await fetch(endpoint())).json()).pages).toMatchObject({
        alpha: { path: savedPath, content: '| A |\n| - |\n| B |' },
        beta: { path: existingPath, content: 'Edited in native editor' },
      });
      const update = await write('beta', { content: 'Updated by an external Agent' });
      expect(update.status).toBe(200);
      expect(await update.json()).toEqual({ success: true, path: existingPath });
      expect(await (await fetch(endpoint('beta'))).json()).toEqual({
        path: existingPath, content: 'Updated by an external Agent', missing: false,
      });
      expect((await (await fetch(endpoint())).json()).pages.beta.content).toBe('Updated by an external Agent');
      expect(fs.readFileSync(path.join(docs, 'existing.md'), 'utf8')).toBe('Updated by an external Agent');
      expect(fs.readdirSync(path.join(docs, 'page-prd'))).toEqual(['alpha.md']);
      expect(fs.existsSync(path.join(docs, '../annotation-source.json'))).toBe(false);
    } finally {
      await server.close();
    }
  });

  it('moves external Markdown into the prototype, keeps relative assets working, and deletes it with the prototype', async () => {
    const root = path.join(createTempRoot('axhub-make-page-prd-move-'), '中文路径', 'project');
    writePrototypeProject(root);
    const prototypeDir = path.join(root, 'src/prototypes/home');
    const sharedDir = path.join(root, 'src/resources');
    fs.mkdirSync(sharedDir, { recursive: true });
    const documentPath = 'src/resources/现有需求.md';
    const sharedPath = path.join(root, documentPath);
    fs.writeFileSync(sharedPath, '# 现有需求\n![流程](流程.png)\n');
    fs.writeFileSync(path.join(sharedDir, '流程.png'), 'image fixture');
    const siblingDir = path.join(root, 'src/prototypes/another');
    fs.mkdirSync(siblingDir, { recursive: true });
    const siblingBinding = path.join(siblingDir, '.page-prds.json');
    fs.writeFileSync(siblingBinding, JSON.stringify({ page: documentPath }));
    const targetDir = path.join(prototypeDir, 'docs/page-prd/alpha');
    fs.mkdirSync(targetDir, { recursive: true });
    fs.writeFileSync(path.join(targetDir, '现有需求.md'), '# 同名现有文件');
    const server = await startActivatedProjectServer(root);
    const endpoint = (route: string) => scopeProjectApiUrl(root, server.origin + route);
    const pageUrl = endpoint('/api/prototype-annotation/page-prd?targetPath=prototypes/home&pageId=alpha');
    const associate = () => fetch(pageUrl, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ documentPath }),
    });
    try {
      const shared = await associate();
      expect(shared.status).toBe(400);
      expect(await shared.json()).toMatchObject({ error: expect.stringContaining('已关联其他原型') });
      expect(fs.existsSync(sharedPath)).toBe(true);
      fs.unlinkSync(siblingBinding);
      const bindingsPath = path.join(prototypeDir, '.page-prds.json');
      const previousBinding = JSON.stringify({ alpha: documentPath });
      fs.writeFileSync(bindingsPath, previousBinding);
      const temporaryBindingPath = `${bindingsPath}.tmp`;
      fs.writeFileSync(temporaryBindingPath, '');
      expect((await associate()).status).toBe(400);
      expect(fs.existsSync(sharedPath)).toBe(true);
      expect(fs.readFileSync(bindingsPath, 'utf8')).toBe(previousBinding);
      expect(fs.readdirSync(targetDir)).toEqual(['现有需求.md']);
      fs.unlinkSync(temporaryBindingPath);

      const moved = await associate();
      const movedPath = 'src/prototypes/home/docs/page-prd/alpha/现有需求-2.md';
      expect(moved.status).toBe(200);
      expect(await moved.json()).toEqual({ success: true, path: movedPath });
      expect(fs.existsSync(sharedPath)).toBe(false);
      expect(fs.readFileSync(path.join(targetDir, '现有需求.md'), 'utf8')).toBe('# 同名现有文件');
      const content = '# 现有需求\n![流程](../../../../../resources/流程.png)\n';
      expect(fs.readFileSync(path.join(root, movedPath), 'utf8')).toBe(content);
      expect(await (await fetch(pageUrl)).json()).toEqual({ path: movedPath, content, missing: false });
      const assets = new URLSearchParams({ path: movedPath, asset: '../../../../../resources/流程.png' });
      const image = await fetch(`${server.origin}/api/projects/${encodeURIComponent(path.basename(root))}/document-asset?${assets}`);
      expect(image.status).toBe(200);
      expect(await image.text()).toBe('image fixture');

      const deleted = await fetch(endpoint('/api/delete'), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: 'src/prototypes/home' }),
      });
      expect(deleted.status).toBe(200);
      expect(fs.existsSync(path.join(root, movedPath))).toBe(false);
      expect(fs.existsSync(path.join(sharedDir, '流程.png'))).toBe(true);
    } finally {
      await server.close();
    }
  });

  it('places standalone PRDs alongside prototype pages and moves them without changing their files', async () => {
    const root = createTempRoot('axhub-make-page-prd-placement-');
    writePrototypeProject(root);
    const prototypeDir = path.join(root, 'src/prototypes/home');
    const sourcePath = path.join(prototypeDir, 'annotation-source.json');
    const server = await startActivatedProjectServer(root);
    const send = async (body: object, status = 200) => {
      const response = await fetch(scopeProjectApiUrl(root, `${server.origin}/api/prototype-annotation/documents`), {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetPath: 'prototypes/home', ...body }),
      });
      const result = await response.json();
      expect(response.status, result.error).toBe(status);
      return result;
    };
    const readTree = () => JSON.parse(fs.readFileSync(sourcePath, 'utf8')).documents.nodes;
    const prototypeParent = 'make-page-prd:section:prototype';
    const overviewParent = 'make-page-prd:section:overview';
    const firstPlacement = { parentId: prototypeParent, beforeId: 'make-page-prd:page:alpha' };
    try {
      await send({ action: 'save-tree', tree: [{ id: 'folder', type: 'folder', title: 'Folder' }] });
      const first = (await send({ action: 'create', title: 'First', prdPlacement: firstPlacement })).node;
      const second = (await send({
        action: 'create', title: 'Second', prdPlacement: { parentId: prototypeParent, beforeId: first.id },
      })).node;
      expect(readTree().slice(1).map(({ id, prdPlacement }: typeof first) => [id, prdPlacement])).toEqual([
        [second.id, firstPlacement], [first.id, firstPlacement],
      ]);
      const savedTree = (await send({ action: 'save-tree', tree: readTree() })).source.documents.nodes;
      expect(savedTree[1].prdPlacement).toEqual(firstPlacement);
      const firstFile = path.join(prototypeDir, first.markdownPath);
      fs.writeFileSync(firstFile, 'Edited content');
      await send({ action: 'move', nodeId: first.id, prdPlacement: { parentId: 'folder' } });
      expect(readTree()[0].children).toEqual([expect.objectContaining({ id: first.id, markdownPath: first.markdownPath })]);
      expect(readTree()[0].children[0]).not.toHaveProperty('prdPlacement');
      await send({ action: 'move', nodeId: first.id, prdPlacement: { parentId: overviewParent, beforeId: 'folder' } });
      expect(readTree().map(({ id }: typeof first) => id)).toEqual([first.id, 'folder', second.id]);
      expect(fs.readFileSync(firstFile, 'utf8')).toBe('Edited content');
      await send({ action: 'move', nodeId: first.id, prdPlacement: { parentId: 'missing' } }, 400);
      await send({ action: 'move', nodeId: first.id, prdPlacement: { parentId: prototypeParent, beforeId: 'folder' } }, 400);
      await send({ action: 'move', nodeId: second.id, prdPlacement: { parentId: 'make-page-prd:page:removed' } });
      await send({ action: 'move', nodeId: first.id, prdPlacement: { parentId: overviewParent, beforeId: second.id } });
      expect(readTree().map(({ id }: typeof first) => id)).toEqual(['folder', first.id, second.id]);
      await send({ action: 'create', title: 'Invalid', prdPlacement: null }, 400);
      expect(fs.existsSync(path.join(prototypeDir, 'docs/Invalid.md'))).toBe(false);

      const binding = await fetch(scopeProjectApiUrl(root,
        `${server.origin}/api/prototype-annotation/page-prd?targetPath=prototypes/home&pageId=alpha`), {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ documentPath: `src/prototypes/home/${first.markdownPath}` }),
      });
      expect(binding.status).toBe(200);
      expect((await send({ action: 'move', nodeId: first.id, prdPlacement: firstPlacement }, 400)).error).toContain('已关联页面 PRD');
      expect(readTree()[1].id).toBe(first.id);
    } finally {
      await server.close();
    }
  });

  it('reports annotation injection status for official template prototypes', async () => {
    const projectRoot = createTempRoot('axhub-make-prototype-annotation-');
    writePrototypeProject(projectRoot);
    const server = await startActivatedProjectServer(projectRoot);

    try {
      const response = await fetch(scopeProjectApiUrl(projectRoot, `${server.origin}/api/prototype-annotation?targetPath=prototypes/home`));
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body).toEqual({
        enabled: false,
        exists: false,
        source: null,
        path: 'src/prototypes/home/annotation-source.json',
      });
    } finally {
      await server.close();
    }
  });

  it('allows preview pages to read annotation status across origins', async () => {
    const projectRoot = createTempRoot('axhub-make-prototype-annotation-');
    writePrototypeProject(projectRoot);
    const server = await startActivatedProjectServer(projectRoot);

    try {
      const response = await fetch(scopeProjectApiUrl(projectRoot, `${server.origin}/api/prototype-annotation?targetPath=prototypes/home`), {
        headers: {
          Origin: 'http://localhost:51720',
        },
      });

      expect(response.status).toBe(200);
      expect(response.headers.get('access-control-allow-origin')).toBe('*');
    } finally {
      await server.close();
    }
  });

  it('preserves and manages the annotation-owned documents directory', async () => {
    const projectRoot = createTempRoot('axhub-make-prototype-annotation-');
    writePrototypeProject(projectRoot);
    const prototypeDir = path.join(projectRoot, 'src/prototypes/home');
    fs.mkdirSync(path.join(prototypeDir, 'docs'), { recursive: true });
    fs.writeFileSync(path.join(prototypeDir, 'docs/existing.md'), '# Existing\n', 'utf8');
    fs.writeFileSync(path.join(prototypeDir, 'docs/interactive.html'), '<!doctype html><main>Interactive</main>', 'utf8');
    fs.writeFileSync(path.join(prototypeDir, 'annotation-source.json'), `${JSON.stringify({
      documentVersion: 1,
      format: 'axhub-annotation-source',
      data: { version: 2, prototypeName: 'home', pageId: 'home', nodes: [], updatedAt: 1 },
      markdownMap: {},
      assetMap: {},
      documents: {
        nodes: [{
          type: 'markdown',
          id: 'existing',
          title: 'Existing',
          markdownPath: 'docs/existing.md',
        }, {
          type: 'html',
          id: 'interactive',
          title: 'Interactive',
          htmlPath: 'docs/interactive.html',
        }],
      },
    }, null, 2)}\n`, 'utf8');
    const server = await startActivatedProjectServer(projectRoot);

    try {
      const statusResponse = await fetch(scopeProjectApiUrl(projectRoot, `${server.origin}/api/prototype-annotation?targetPath=prototypes/home`));
      const statusBody = await statusResponse.json();
      expect(statusResponse.status).toBe(200);
      expect(statusBody.source.documents.nodes[0]).toMatchObject({
        id: 'existing',
        markdownPath: 'docs/existing.md',
        markdown: '# Existing\n',
      });
      expect(statusBody.source.documents.nodes[1]).toMatchObject({
        type: 'html',
        id: 'interactive',
        htmlPath: 'docs/interactive.html',
      });

      const createResponse = await fetch(scopeProjectApiUrl(projectRoot, `${server.origin}/api/prototype-annotation/documents`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetPath: 'prototypes/home', action: 'create', title: '新增文档' }),
      });
      const createBody = await createResponse.json();
      expect(createResponse.status).toBe(200);
      expect(createBody.node).toMatchObject({
        type: 'markdown',
        title: '新增文档',
        readerMode: 'split',
      });
      expect(createBody.node.markdownPath).toMatch(/^docs\/新增文档(?:-\d+)?\.md$/u);
      expect(fs.existsSync(path.join(prototypeDir, createBody.node.markdownPath))).toBe(true);

      const refreshedStatusResponse = await fetch(scopeProjectApiUrl(projectRoot, `${server.origin}/api/prototype-annotation?targetPath=prototypes/home`));
      const refreshedStatusBody = await refreshedStatusResponse.json();
      expect(refreshedStatusBody.source.documents.nodes).toContainEqual(expect.objectContaining({
        id: createBody.node.id,
        readerMode: 'split',
      }));

      const deleteResponse = await fetch(scopeProjectApiUrl(projectRoot, `${server.origin}/api/prototype-annotation/documents`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetPath: 'prototypes/home', action: 'delete', nodeId: createBody.node.id }),
      });
      const deleteBody = await deleteResponse.json();
      expect(deleteResponse.status).toBe(200);
      expect(deleteBody.source.documents.nodes).toHaveLength(2);
      expect(fs.existsSync(path.join(prototypeDir, createBody.node.markdownPath))).toBe(false);

      const deleteHtmlResponse = await fetch(scopeProjectApiUrl(projectRoot, `${server.origin}/api/prototype-annotation/documents`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetPath: 'prototypes/home', action: 'delete', nodeId: 'interactive' }),
      });
      const deleteHtmlBody = await deleteHtmlResponse.json();
      expect(deleteHtmlResponse.status).toBe(200);
      expect(deleteHtmlBody.source.documents.nodes).toHaveLength(1);
      expect(fs.existsSync(path.join(prototypeDir, 'docs/interactive.html'))).toBe(false);
    } finally {
      await server.close();
    }
  });

  it('allows preview pages to preflight annotation node writes', async () => {
    const projectRoot = createTempRoot('axhub-make-prototype-annotation-');
    writePrototypeProject(projectRoot);
    const server = await startActivatedProjectServer(projectRoot);

    try {
      const response = await fetch(scopeProjectApiUrl(projectRoot, `${server.origin}/api/prototype-annotation/node`), {
        method: 'OPTIONS',
        headers: {
          Origin: 'http://localhost:51720',
          'Access-Control-Request-Method': 'PUT',
          'Access-Control-Request-Headers': 'content-type',
        },
      });

      expect(response.status).toBe(204);
      expect(response.headers.get('access-control-allow-origin')).toBe('*');
      expect(response.headers.get('access-control-allow-methods')).toContain('PUT');
      expect(response.headers.get('access-control-allow-headers')?.toLowerCase()).toContain('content-type');
    } finally {
      await server.close();
    }
  });

  it('ignores non-HTML paths declared as HTML document nodes', async () => {
    const projectRoot = createTempRoot('axhub-make-prototype-annotation-');
    writePrototypeProject(projectRoot);
    const prototypeDir = path.join(projectRoot, 'src/prototypes/home');
    fs.writeFileSync(path.join(prototypeDir, 'annotation-source.json'), `${JSON.stringify({
      documentVersion: 1,
      format: 'axhub-annotation-source',
      data: { version: 2, prototypeName: 'home', pageId: 'home', nodes: [], updatedAt: 1 },
      markdownMap: {},
      assetMap: {},
      documents: {
        nodes: [
          { type: 'html', id: 'invalid-extension', title: 'Invalid extension', htmlPath: 'docs/not-markdown.txt' },
          { type: 'html', id: 'unsafe', title: 'Unsafe', htmlPath: '../outside.html' },
        ],
      },
    }, null, 2)}\n`, 'utf8');
    const server = await startActivatedProjectServer(projectRoot);

    try {
      const response = await fetch(scopeProjectApiUrl(projectRoot, `${server.origin}/api/prototype-annotation?targetPath=prototypes/home`));
      const body = await response.json();
      expect(response.status).toBe(200);
      expect(body.source.documents.nodes).toEqual([]);
    } finally {
      await server.close();
    }
  });

  it('reports source files without AnnotationViewer integration as not enabled', async () => {
    const projectRoot = createTempRoot('axhub-make-prototype-annotation-');
    writePrototypeProject(projectRoot);
    const prototypeDir = path.join(projectRoot, 'src/prototypes/home');
    fs.writeFileSync(path.join(prototypeDir, 'annotation-source.json'), `${JSON.stringify({
      documentVersion: 1,
      format: 'axhub-annotation-source',
      data: {
        version: 2,
        prototypeName: 'home',
        pageId: 'home',
        nodes: [],
        updatedAt: 1,
      },
      markdownMap: {},
      assetMap: {},
    }, null, 2)}\n`, 'utf8');
    const server = await startActivatedProjectServer(projectRoot);

    try {
      const response = await fetch(scopeProjectApiUrl(projectRoot, `${server.origin}/api/prototype-annotation?targetPath=prototypes/home`));
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body).toMatchObject({
        enabled: false,
        exists: true,
        path: 'src/prototypes/home/annotation-source.json',
        source: {
          format: 'axhub-annotation-source',
        },
      });
    } finally {
      await server.close();
    }
  });

  it('enables annotation by creating source and wiring the prototype entry', async () => {
    const projectRoot = createTempRoot('axhub-make-prototype-annotation-');
    writePrototypeProject(projectRoot);
    const server = await startActivatedProjectServer(projectRoot);

    try {
      const indexPath = path.join(projectRoot, 'src/prototypes/home/index.tsx');
      const originalIndexSource = fs.readFileSync(indexPath, 'utf8');
      const first = await fetch(scopeProjectApiUrl(projectRoot, `${server.origin}/api/prototype-annotation/enable`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetPath: 'prototypes/home' }),
      });
      expect(first.status).toBe(200);
      expect(await first.json()).toMatchObject({
        ok: true,
        enabled: true,
        changedIndex: true,
        path: 'src/prototypes/home/annotation-source.json',
        source: {
          documentVersion: 1,
          format: 'axhub-annotation-source',
          data: {
            version: 2,
            prototypeName: 'home',
            nodes: [],
          },
        },
      });

      const sourcePath = path.join(projectRoot, 'src/prototypes/home/annotation-source.json');
      expect(fs.existsSync(sourcePath)).toBe(true);
      const nextIndexSource = fs.readFileSync(indexPath, 'utf8');
      expect(nextIndexSource).not.toBe(originalIndexSource);
      expect(nextIndexSource).toContain("import { AnnotationViewer, type AnnotationSourceDocument } from '@axhub/annotation';");
      expect(nextIndexSource).toContain("import annotationSourceDocument from './annotation-source.json';");
      expect(nextIndexSource).toContain('<AnnotationViewer');
      expect(nextIndexSource).toContain('source={annotationSourceDocument as unknown as AnnotationSourceDocument}');
      expect(nextIndexSource).toContain("new URLSearchParams(window.location.hash.replace(/^#/, '')).get('page')");
      expect(nextIndexSource).toContain("new URLSearchParams(window.location.search.replace(/^\\?/, '')).get('page')");
      expect(nextIndexSource).toContain("typeof pageId === 'string' && /^[a-z0-9-]+$/u.test(pageId)");
      expect(nextIndexSource).toContain('onDirectoryRoute: (node) => {');
      expect(nextIndexSource).toContain("typeof node.route === 'string' && /^[a-z0-9-]+$/u.test(node.route)");
      expect(nextIndexSource).toContain('window.location.hash = `page=${node.route}`;');

      const second = await fetch(scopeProjectApiUrl(projectRoot, `${server.origin}/api/prototype-annotation/enable`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetPath: 'prototypes/home' }),
      });
      expect(second.status).toBe(200);
      expect(await second.json()).toMatchObject({
        ok: true,
        enabled: true,
        changedIndex: false,
      });
      expect(fs.readFileSync(indexPath, 'utf8')).toBe(nextIndexSource);
    } finally {
      await server.close();
    }
  });

  it('wires the viewer into every JSX return of the default component', async () => {
    const projectRoot = createTempRoot('axhub-make-prototype-annotation-');
    writePrototypeProject(projectRoot, [
      'export default function Home({ page }: { page: string }) {',
      '  function Nested() { return <span />; }',
      '  if (page === "hidden") return null;',
      '  if (page === "export") return <article />;',
      '  return <main><Nested /></main>;',
      '}',
    ].join('\n'));
    const server = await startActivatedProjectServer(projectRoot);

    try {
      const url = scopeProjectApiUrl(projectRoot, `${server.origin}/api/prototype-annotation/enable`);
      const enable = () => fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetPath: 'prototypes/home' }),
      });
      const first = await enable();
      expect(first.status).toBe(200);
      expect(await first.json()).toMatchObject({ enabled: true, changedIndex: true });
      const indexPath = path.join(projectRoot, 'src/prototypes/home/index.tsx');
      const source = fs.readFileSync(indexPath, 'utf8');
      expect(source).toMatch(/if \(page === "export"\) return <>\s*<article \/>\s*<AnnotationViewer/);
      expect(source).toMatch(/return <>\s*<main><Nested \/><\/main>\s*<AnnotationViewer/);
      expect(source.match(/<AnnotationViewer\b/g)).toHaveLength(2);
      expect(source).toContain('function Nested() { return <span />; }');
      expect(source).toContain('if (page === "hidden") return null;');

      const second = await enable();
      expect(await second.json()).toMatchObject({ enabled: true, changedIndex: false });
      expect(fs.readFileSync(indexPath, 'utf8')).toBe(source);
    } finally {
      await server.close();
    }
  });

  it('creates a standard page directory from valid multi-page metadata', async () => {
    const projectRoot = createTempRoot('axhub-make-prototype-annotation-');
    writePrototypeProject(projectRoot);
    const server = await startActivatedProjectServer(projectRoot);

    try {
      const response = await fetch(scopeProjectApiUrl(projectRoot, `${server.origin}/api/prototype-annotation/enable`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetPath: 'prototypes/home',
          pages: [
            { id: 'home', title: ' 首页 ' },
            { id: 'INVALID', title: '无效页面' },
            { id: 'orders', title: '订单列表', group: '业务' },
            { id: 'home', title: '重复首页' },
            { id: 'empty-title', title: '   ' },
          ],
        }),
      });
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body.source.directory).toEqual({
        nodes: [{
          type: 'folder',
          id: 'directory-pages',
          title: '页面',
          defaultExpanded: true,
          children: [
            { type: 'route', id: 'route-home', title: '首页', route: 'home' },
            { type: 'route', id: 'route-orders', title: '订单列表', route: 'orders' },
          ],
        }],
      });
      expect(JSON.parse(fs.readFileSync(
        path.join(projectRoot, 'src/prototypes/home/annotation-source.json'),
        'utf8',
      )).directory).toEqual(body.source.directory);
    } finally {
      await server.close();
    }
  });

  it.each([
    { label: 'missing page metadata', pages: undefined },
    { label: 'a single valid page', pages: [{ id: 'home', title: '首页' }] },
  ])('does not create a directory with $label', async ({ pages }) => {
    const projectRoot = createTempRoot('axhub-make-prototype-annotation-');
    writePrototypeProject(projectRoot);
    const server = await startActivatedProjectServer(projectRoot);

    try {
      const response = await fetch(scopeProjectApiUrl(projectRoot, `${server.origin}/api/prototype-annotation/enable`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetPath: 'prototypes/home',
          ...(pages ? { pages } : {}),
        }),
      });
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body.source).not.toHaveProperty('directory');
    } finally {
      await server.close();
    }
  });

  it('preserves an existing annotation directory when enabling repeatedly', async () => {
    const projectRoot = createTempRoot('axhub-make-prototype-annotation-');
    writePrototypeProject(projectRoot);
    const sourcePath = path.join(projectRoot, 'src/prototypes/home/annotation-source.json');
    const existingDirectory = {
      nodes: [{ type: 'markdown', id: 'doc-overview', title: '说明', markdown: '# 说明' }],
    };
    fs.writeFileSync(sourcePath, `${JSON.stringify({
      documentVersion: 1,
      format: 'axhub-annotation-source',
      data: {
        version: 2,
        prototypeName: 'home',
        pageId: 'home',
        nodes: [],
        updatedAt: 1,
      },
      markdownMap: {},
      assetMap: {},
      directory: existingDirectory,
    }, null, 2)}\n`, 'utf8');
    const server = await startActivatedProjectServer(projectRoot);

    try {
      const request = () => fetch(scopeProjectApiUrl(projectRoot, `${server.origin}/api/prototype-annotation/enable`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetPath: 'prototypes/home',
          pages: [
            { id: 'home', title: '首页' },
            { id: 'orders', title: '订单' },
          ],
        }),
      });
      await request();
      const response = await request();
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body.source.directory).toEqual(existingDirectory);
    } finally {
      await server.close();
    }
  });

  it('adds AnnotationViewer even when the prototype already imports other annotation helpers', async () => {
    const projectRoot = createTempRoot('axhub-make-prototype-annotation-');
    writePrototypeProject(projectRoot, [
      "import { useProtoDevState } from '@axhub/annotation';",
      '',
      'const Home = () => {',
      '  useProtoDevState();',
      '  return <main id="hero" />;',
      '};',
      '',
      'export default Home;',
      '',
    ].join('\n'));
    const server = await startActivatedProjectServer(projectRoot);

    try {
      const response = await fetch(scopeProjectApiUrl(projectRoot, `${server.origin}/api/prototype-annotation/enable`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetPath: 'prototypes/home' }),
      });
      const body = await response.json();
      const indexPath = path.join(projectRoot, 'src/prototypes/home/index.tsx');
      const nextIndexSource = fs.readFileSync(indexPath, 'utf8');

      expect(response.status).toBe(200);
      expect(body).toMatchObject({
        ok: true,
        enabled: true,
        changedIndex: true,
      });
      expect(nextIndexSource).toContain("import { AnnotationViewer, type AnnotationSourceDocument } from '@axhub/annotation';");
      expect(nextIndexSource).toContain("import { useProtoDevState } from '@axhub/annotation';");
      expect(nextIndexSource).toContain("import annotationSourceDocument from './annotation-source.json';");
      expect(nextIndexSource).toContain('<AnnotationViewer');
    } finally {
      await server.close();
    }
  });

  it('writes markdown for an existing annotation node without changing controls', async () => {
    const projectRoot = createTempRoot('axhub-make-prototype-annotation-');
    writePrototypeProject(projectRoot);
    const prototypeDir = path.join(projectRoot, 'src/prototypes/home');
    fs.writeFileSync(path.join(prototypeDir, 'annotation-source.json'), `${JSON.stringify({
      documentVersion: 1,
      format: 'axhub-annotation-source',
      data: {
        version: 2,
        prototypeName: 'home',
        updatedAt: 1,
        nodes: [
          {
            id: 'hero',
            index: 1,
            locator: { selectors: ['#hero'], path: [] },
            aiPrompt: '',
            annotationText: '',
            hasMarkdown: true,
            color: '#1677FF',
            images: [],
            controls: [{ type: 'segmented', attributeId: 'state', displayName: '状态', options: [] }],
            createdAt: 1,
            updatedAt: 1,
          },
        ],
      },
      markdownMap: { hero: '旧内容' },
      assetMap: {},
    }, null, 2)}\n`, 'utf8');
    const server = await startActivatedProjectServer(projectRoot);

    try {
      const response = await fetch(scopeProjectApiUrl(projectRoot, `${server.origin}/api/prototype-annotation/node`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetPath: 'prototypes/home',
          nodeId: 'hero',
          markdown: '# 新需求',
        }),
      });
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body).toMatchObject({
        ok: true,
        source: {
          markdownMap: {
            hero: '# 新需求',
          },
        },
      });
      expect(body.source.data.nodes[0].controls).toEqual([
        { type: 'segmented', attributeId: 'state', displayName: '状态', options: [] },
      ]);
      expect(JSON.parse(fs.readFileSync(path.join(prototypeDir, 'annotation-source.json'), 'utf8')).markdownMap.hero).toBe('# 新需求');
    } finally {
      await server.close();
    }
  });

  it('deletes an existing annotation node when writing empty markdown', async () => {
    const projectRoot = createTempRoot('axhub-make-prototype-annotation-');
    writePrototypeProject(projectRoot);
    const prototypeDir = path.join(projectRoot, 'src/prototypes/home');
    fs.writeFileSync(path.join(prototypeDir, 'annotation-source.json'), `${JSON.stringify({
      documentVersion: 1,
      format: 'axhub-annotation-source',
      data: {
        version: 2,
        prototypeName: 'home',
        updatedAt: 1,
        nodes: [
          {
            id: 'hero',
            index: 1,
            locator: { selectors: ['#hero'], path: [] },
            aiPrompt: '',
            annotationText: '',
            hasMarkdown: true,
            color: '#1677FF',
            images: [],
            createdAt: 1,
            updatedAt: 1,
          },
          {
            id: 'footer',
            index: 2,
            locator: { selectors: ['#footer'], path: [] },
            aiPrompt: '',
            annotationText: '',
            hasMarkdown: true,
            color: '#1677FF',
            images: [],
            createdAt: 1,
            updatedAt: 1,
          },
        ],
      },
      markdownMap: { hero: '旧内容', footer: '页脚需求' },
      assetMap: {},
    }, null, 2)}\n`, 'utf8');
    const server = await startActivatedProjectServer(projectRoot);

    try {
      const response = await fetch(scopeProjectApiUrl(projectRoot, `${server.origin}/api/prototype-annotation/node`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetPath: 'prototypes/home',
          nodeId: 'hero',
          markdown: '',
        }),
      });
      const body = await response.json();
      const persisted = JSON.parse(fs.readFileSync(path.join(prototypeDir, 'annotation-source.json'), 'utf8'));

      expect(response.status).toBe(200);
      expect(body).toMatchObject({
        ok: true,
        nodeId: 'hero',
      });
      expect(body.source.data.nodes.map((node: { id: string }) => node.id)).toEqual(['footer']);
      expect(body.source.markdownMap).toEqual({ footer: '页脚需求' });
      expect(persisted.data.nodes.map((node: { id: string }) => node.id)).toEqual(['footer']);
      expect(persisted.markdownMap).toEqual({ footer: '页脚需求' });
    } finally {
      await server.close();
    }
  });

  it('drops markdown entries that no longer have annotation nodes', async () => {
    const projectRoot = createTempRoot('axhub-make-prototype-annotation-');
    writePrototypeProject(projectRoot);
    const prototypeDir = path.join(projectRoot, 'src/prototypes/home');
    fs.writeFileSync(path.join(prototypeDir, 'annotation-source.json'), `${JSON.stringify({
      documentVersion: 1,
      format: 'axhub-annotation-source',
      data: {
        version: 2,
        prototypeName: 'home',
        updatedAt: 1,
        nodes: [
          {
            id: 'hero',
            index: 1,
            locator: { selectors: ['#hero'], path: [] },
            aiPrompt: '',
            annotationText: '',
            hasMarkdown: true,
            color: '#1677FF',
            images: [],
            createdAt: 1,
            updatedAt: 1,
          },
        ],
      },
      markdownMap: {
        hero: '旧内容',
        orphan: '不应继续保留',
      },
      assetMap: {},
    }, null, 2)}\n`, 'utf8');
    const server = await startActivatedProjectServer(projectRoot);

    try {
      const statusResponse = await fetch(scopeProjectApiUrl(projectRoot, `${server.origin}/api/prototype-annotation?targetPath=prototypes%2Fhome`));
      const statusBody = await statusResponse.json();

      expect(statusResponse.status).toBe(200);
      expect(statusBody.source.markdownMap).toEqual({ hero: '旧内容' });

      const writeResponse = await fetch(scopeProjectApiUrl(projectRoot, `${server.origin}/api/prototype-annotation/node`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetPath: 'prototypes/home',
          nodeId: 'hero',
          markdown: '# 新需求',
        }),
      });
      const writeBody = await writeResponse.json();
      const persisted = JSON.parse(fs.readFileSync(path.join(prototypeDir, 'annotation-source.json'), 'utf8'));

      expect(writeResponse.status).toBe(200);
      expect(writeBody.source.markdownMap).toEqual({ hero: '# 新需求' });
      expect(persisted.markdownMap).toEqual({ hero: '# 新需求' });
    } finally {
      await server.close();
    }
  });

  it('updates an existing annotation node when the selected element locator shares a selector', async () => {
    const projectRoot = createTempRoot('axhub-make-prototype-annotation-');
    writePrototypeProject(projectRoot);
    const prototypeDir = path.join(projectRoot, 'src/prototypes/home');
    fs.writeFileSync(path.join(prototypeDir, 'annotation-source.json'), `${JSON.stringify({
      documentVersion: 1,
      format: 'axhub-annotation-source',
      data: {
        version: 2,
        prototypeName: 'home',
        updatedAt: 1,
        nodes: [
          {
            id: 'hero',
            index: 1,
            locator: { selectors: ['#hero'] },
            aiPrompt: '',
            annotationText: '',
            hasMarkdown: true,
            color: '#1677FF',
            images: [],
            createdAt: 1,
            updatedAt: 1,
          },
        ],
      },
      markdownMap: { hero: '旧内容' },
      assetMap: {},
    }, null, 2)}\n`, 'utf8');
    const server = await startActivatedProjectServer(projectRoot);

    try {
      const response = await fetch(scopeProjectApiUrl(projectRoot, `${server.origin}/api/prototype-annotation/node`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetPath: 'prototypes/home',
          locator: {
            selectors: ['#hero'],
            fingerprint: 'main|id=hero',
            path: [{ tag: 'main', index: 0 }],
          },
          markdown: '# 更新后的需求',
        }),
      });
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body.nodeId).toBe('hero');
      expect(body.source.data.nodes).toHaveLength(1);
      expect(body.source.markdownMap.hero).toBe('# 更新后的需求');
    } finally {
      await server.close();
    }
  });

  it('creates a markdown annotation node for a selected element when none exists', async () => {
    const projectRoot = createTempRoot('axhub-make-prototype-annotation-');
    writePrototypeProject(projectRoot);
    const server = await startActivatedProjectServer(projectRoot);

    try {
      await fetch(scopeProjectApiUrl(projectRoot, `${server.origin}/api/prototype-annotation/enable`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetPath: 'prototypes/home' }),
      });
      const response = await fetch(scopeProjectApiUrl(projectRoot, `${server.origin}/api/prototype-annotation/node`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetPath: 'prototypes/home',
          pageId: 'checkout',
          locator: { selectors: ['#hero'], path: [] },
          markdown: '新增需求',
        }),
      });
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body.nodeId).toMatch(/^annotation-/u);
      expect(body.source.data.nodes[0]).toMatchObject({
        id: body.nodeId,
        hasMarkdown: true,
        annotationText: '',
        color: '#1677FF',
        pageId: 'checkout',
        locator: { selectors: ['#hero'], path: [] },
      });
      expect(body.source.data.nodes[0]).not.toHaveProperty('title');
      expect(body.source.markdownMap[body.nodeId]).toBe('新增需求');
    } finally {
      await server.close();
    }
  });

  it('creates a separate annotation node when the locator matches a different page', async () => {
    const projectRoot = createTempRoot('axhub-make-prototype-annotation-');
    writePrototypeProject(projectRoot);
    const prototypeDir = path.join(projectRoot, 'src/prototypes/home');
    fs.writeFileSync(path.join(prototypeDir, 'annotation-source.json'), `${JSON.stringify({
      documentVersion: 1,
      format: 'axhub-annotation-source',
      data: {
        version: 2,
        prototypeName: 'home',
        updatedAt: 1,
        nodes: [
          {
            id: 'home-hero',
            index: 1,
            pageId: 'home',
            locator: { selectors: ['#hero'] },
            aiPrompt: '',
            annotationText: '',
            hasMarkdown: true,
            color: '#1677FF',
            images: [],
            createdAt: 1,
            updatedAt: 1,
          },
        ],
      },
      markdownMap: { 'home-hero': '首页需求' },
      assetMap: {},
    }, null, 2)}\n`, 'utf8');
    const server = await startActivatedProjectServer(projectRoot);

    try {
      const response = await fetch(scopeProjectApiUrl(projectRoot, `${server.origin}/api/prototype-annotation/node`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetPath: 'prototypes/home',
          pageId: 'checkout',
          locator: { selectors: ['#hero'] },
          markdown: '结算页需求',
        }),
      });
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body.nodeId).toMatch(/^annotation-/u);
      expect(body.nodeId).not.toBe('home-hero');
      expect(body.source.data.nodes).toHaveLength(2);
      expect(body.source.data.nodes[0]).toMatchObject({
        id: 'home-hero',
        pageId: 'home',
      });
      expect(body.source.data.nodes[1]).toMatchObject({
        id: body.nodeId,
        pageId: 'checkout',
        locator: { selectors: ['#hero'] },
      });
      expect(body.source.markdownMap['home-hero']).toBe('首页需求');
      expect(body.source.markdownMap[body.nodeId]).toBe('结算页需求');
    } finally {
      await server.close();
    }
  });

  it('returns preprocessed directory markdownPath documents for preview refresh', async () => {
    const projectRoot = createTempRoot('axhub-make-prototype-annotation-');
    writePrototypeProject(projectRoot);
    const prototypeDir = path.join(projectRoot, 'src/prototypes/home');
    fs.mkdirSync(path.join(prototypeDir, 'docs'), { recursive: true });
    fs.writeFileSync(path.join(prototypeDir, 'docs/prd.md'), '# Home PRD\n\n目录正文', 'utf8');
    fs.writeFileSync(path.join(prototypeDir, 'annotation-source.json'), `${JSON.stringify({
      documentVersion: 1,
      format: 'axhub-annotation-source',
      data: {
        version: 2,
        prototypeName: 'home',
        pageId: 'home',
        updatedAt: 1,
        nodes: [],
      },
      markdownMap: {},
      assetMap: {},
      directory: {
        nodes: [
          {
            type: 'markdown',
            id: 'prd',
            title: 'PRD',
            markdownPath: 'docs/prd.md',
          },
        ],
      },
    }, null, 2)}\n`, 'utf8');
    const server = await startActivatedProjectServer(projectRoot);

    try {
      const response = await fetch(scopeProjectApiUrl(projectRoot, `${server.origin}/api/prototype-annotation?targetPath=prototypes/home`));
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body.source.directory.nodes[0]).toMatchObject({
        type: 'markdown',
        markdownPath: 'docs/prd.md',
        markdown: '# Home PRD\n\n目录正文',
      });
      expect(body.source.directory.nodes[0]).not.toHaveProperty('markdownEditUrl');
    } finally {
      await server.close();
    }
  });

  it('rejects unsafe and non-official prototype annotation targets', async () => {
    const projectRoot = createTempRoot('axhub-make-prototype-annotation-');
    writeProjectMetadata(projectRoot, {
      resourceWriteTargets: {
        prototypes: { type: 'project-relative-path', path: 'screens' },
      },
    });
    fs.mkdirSync(path.join(projectRoot, 'screens/home'), { recursive: true });
    const server = await startActivatedProjectServer(projectRoot);

    try {
      const escaped = await fetch(scopeProjectApiUrl(projectRoot, `${server.origin}/api/prototype-annotation?targetPath=prototypes/../home`));
      expect(escaped.status).toBe(403);

      const nonOfficial = await fetch(scopeProjectApiUrl(projectRoot, `${server.origin}/api/prototype-annotation?targetPath=prototypes/home`));
      expect(nonOfficial.status).toBe(403);
      expect(await nonOfficial.json()).toMatchObject({
        error: 'Prototype annotation is limited to official src/prototypes templates',
      });
    } finally {
      await server.close();
    }
  });
});
