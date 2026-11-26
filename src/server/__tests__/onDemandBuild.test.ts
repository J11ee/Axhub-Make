import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

import { afterEach, describe, expect, it } from 'vitest';

import { __onDemandBuildTestUtils, buildOnDemand } from '../onDemandBuild.ts';
import { buildExportHtmlStaticFiles } from '../exportHtmlArchive.ts';

const tempRoots: string[] = [];
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function createTempProject() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'axhub-on-demand-build-'));
  tempRoots.push(root);
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'src', 'entry.tsx'),
    [
      'import React from "react";',
      'export default function Entry() {',
      '  return React.createElement("div", { className: "entry" }, "Hello");',
      '}',
      '',
    ].join('\n'),
    'utf8',
  );
  return root;
}

function writeJson(filePath: string, value: unknown) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2), 'utf8');
}

function writeFile(filePath: string, content: string) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
}

function writeFakePackage(projectRoot: string, packageName: string, packageJson: Record<string, unknown>, content: string) {
  const packageRoot = path.join(projectRoot, 'node_modules', ...packageName.split('/'));
  writeJson(path.join(packageRoot, 'package.json'), {
    name: packageName,
    version: '0.0.0-test',
    ...packageJson,
  });
  writeFile(path.join(packageRoot, String(packageJson.main || 'index.js')), content);
}

function writeFakeBuildToolchain(projectRoot: string) {
  writeFakePackage(
    projectRoot,
    'vite',
    { main: 'index.cjs' },
    [
      'module.exports.defineConfig = (config) => config;',
      'Object.assign(module.exports, { mergeConfig: (config) => config });',
      'const asyncFunctions = ["build"];',
      'asyncFunctions.forEach((name) => {',
      '  module.exports[name] = async () => ({',
      '    output: [{ type: "chunk", fileName: "entry.js", code: "var UserComponent = function Entry(){ return \\"Hello\\"; };" }],',
      '  });',
      '});',
      '',
    ].join('\n'),
  );
  writeFakePackage(
    projectRoot,
    '@vitejs/plugin-react',
    { type: 'module', main: 'index.js' },
    'export default function react() { return { name: "fake-react" }; }\n',
  );
  writeFakePackage(
    projectRoot,
    '@tailwindcss/vite',
    { type: 'module', main: 'index.js' },
    'export default function tailwindcss() { return { name: "fake-tailwind" }; }\n',
  );
}

function writeFakeAnnotationRuntimePackage(projectRoot: string) {
  writeFakePackage(
    projectRoot,
    '@axhub/annotation',
    { type: 'module', main: 'index.js' },
    [
      'import React from "react";',
      'export function AnnotationViewer() {',
      '  return React.createElement("div", null, "Annotation Runtime");',
      '}',
      '',
    ].join('\n'),
  );
}

afterEach(() => {
  for (const root of tempRoots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

describe('buildOnDemand', () => {
  it('replaces embedded images with dimension-preserving gray SVG placeholders', () => {
    const pngHeader = Buffer.alloc(24);
    pngHeader.writeUInt32BE(640, 16);
    pngHeader.writeUInt32BE(360, 20);
    const originalDataUrl = `data:image/png;base64,${pngHeader.toString('base64')}`;

    const result = __onDemandBuildTestUtils.replaceEmbeddedImageAssets(`const image = "${originalDataUrl}";`);
    const placeholderDataUrl = result.match(/data:image\/svg\+xml;base64,[A-Za-z\d+/=]+/u)?.[0];
    const placeholderSvg = placeholderDataUrl
      ? Buffer.from(placeholderDataUrl.split(',')[1], 'base64').toString('utf8')
      : '';

    expect(result).not.toContain(originalDataUrl);
    expect(placeholderSvg).toContain('width="640" height="360"');
    expect(placeholderSvg).toContain('fill="#f2f4f7"');
  });

  it('replaces URI-encoded SVG images while preserving their viewBox ratio', () => {
    const originalDataUrl = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 120"></svg>')}`;

    const result = __onDemandBuildTestUtils.replaceEmbeddedImageAssets(`const image = "${originalDataUrl}";`);
    const placeholderDataUrl = result.match(/data:image\/svg\+xml;base64,[A-Za-z\d+/=]+/u)?.[0];
    const placeholderSvg = placeholderDataUrl
      ? Buffer.from(placeholderDataUrl.split(',')[1], 'base64').toString('utf8')
      : '';

    expect(result).not.toContain(originalDataUrl);
    expect(placeholderSvg).toContain('width="300" height="120"');
  });

  it('normalizes named exports from CJS module default objects', () => {
    const build = () => ({ output: [] });

    expect(__onDemandBuildTestUtils.getPackageExport({ default: { build } }, 'build', 'vite')).toBe(build);
    expect(__onDemandBuildTestUtils.getPackageExport({ build }, 'build', 'vite')).toBe(build);
  });

  it('builds a simple entry with the workspace Vite toolchain', async () => {
    const root = createTempProject();

    const result = await buildOnDemand(root, path.join(root, 'src', 'entry.tsx'));

    expect(result.jsCode).toContain('UserComponent');
    expect(result.jsCode).toContain('Hello');
    expect(result.metadata.usesAnnotationRuntime).toBe(false);
  });

  it('includes same-directory style.css even when the entry does not import it', async () => {
    const root = createTempProject();
    writeFile(
      path.join(root, 'src', 'style.css'),
      [
        '.entry {',
        '  color: rgb(12 34 56);',
        '}',
        '',
      ].join('\n'),
    );

    const result = await buildOnDemand(root, path.join(root, 'src', 'entry.tsx'));

    expect(result.cssText).toContain('.entry');
    expect(result.cssText).toMatch(/(?:#0c2238|rgb\(12 34 56\))/u);
  });

  it('reports when an entry bundles the annotation runtime', async () => {
    const root = createTempProject();
    writeFakeAnnotationRuntimePackage(root);
    writeFile(
      path.join(root, 'src', 'entry.tsx'),
      [
        'import React from "react";',
        'import { AnnotationViewer } from "@axhub/annotation";',
        'export default function Entry() {',
        '  return React.createElement(AnnotationViewer, { source: { format: "axhub-annotation-source", data: { version: 1, nodes: [] } } });',
        '}',
        '',
      ].join('\n'),
    );

    const result = await buildOnDemand(root, path.join(root, 'src', 'entry.tsx'));

    expect(result.metadata.usesAnnotationRuntime).toBe(true);
  });

  it('embeds the offline directory runtime and stored PRD in HTML exports', async () => {
    const root = createTempProject();
    writeFakeAnnotationRuntimePackage(root);
    const prototypeDir = path.join(root, 'src', 'prototypes', 'home');
    const entry = path.join(prototypeDir, 'index.tsx');
    writeFile(entry, 'import { AnnotationViewer } from "@axhub/annotation"; export default AnnotationViewer;');
    writeJson(path.join(prototypeDir, '.page-prds.json'), { dashboard: 'src/prototypes/home/docs/dashboard.md' });
    writeFile(path.join(prototypeDir, 'docs/dashboard.md'), [
      '# Saved dashboard requirements',
      '![asset](/media/dashboard.png)',
      '==旧高光==',
      '<mark data-color="#dcfce7" style="background-color: #dcfce7; color: inherit">绿色高光</mark>',
      '9. Parent\n   - Child\n10. Next parent\n    - Next child',
    ].join('\n\n'));

    const options = { projectRoot: root, sourceFile: entry, entryName: 'home', displayName: 'Home', group: 'prototypes' };
    const exported = await buildExportHtmlStaticFiles({ ...options, includePageDirectories: true });
    const normal = await buildExportHtmlStaticFiles(options);
    const getScript = (files: typeof exported) => files.find((file) => file.path === 'index.js')?.body.toString();
    const getHtml = (files: typeof exported) => files.find((file) => file.path === 'index.html')?.body.toString();

    expect(getHtml(exported)).toContain('<div data-axhub-export-canvas><div id="root"></div></div>');
    expect(getHtml(normal)).not.toContain('data-axhub-export-canvas');
    expect(getScript(exported)).toContain('axhub:prototype-route-info');
    expect(getScript(exported)).toContain('data-axhub-page-prd-typography');
    expect(getScript(exported)).toContain('system-ui, "Microsoft YaHei", sans-serif');
    expect(getScript(exported)).toContain('font: 400 16px/1.6');
    expect(getScript(exported)).toContain('li > :is(ul, ol) { margin-block: 0; padding-block-start: .125em; }');
    expect(getScript(exported)).toContain('p + ul { margin-block-start: .5em; }');
    expect(getScript(exported)).toContain('ul:has(+ p) { margin-block-end: .5em; }');
    expect(getScript(exported)).toContain('10. Next parent\n    - Next child');
    expect(getScript(exported)).toContain('margin-top: 20px');
    expect(getScript(exported)).toContain('padding-inline:');
    expect(getScript(exported)).not.toContain('fonts.googleapis.com');
    expect(getScript(exported)).toContain('# Saved dashboard requirements');
    expect(getScript(exported)).toContain('./media/dashboard.png');
    expect(getScript(exported)).toContain('==旧高光==');
    expect(getScript(exported)).toContain('background-color: #dcfce7; color: inherit');
    expect(getScript(normal)).not.toContain('Saved dashboard requirements');
    expect(getScript(normal)).not.toContain('data-axhub-page-prd-typography');
  });

  it('exports a local reader and emits routes from the older Make router in a standalone page', async () => {
    const root = createTempProject();
    const prototypeDir = path.join(root, 'src/prototypes/home');
    const entry = path.join(prototypeDir, 'index.tsx');
    writeFile(entry, `import { notify } from '../../common/useHashPage';
      export default function Entry() { notify(); return null; }`);
    const router = path.join(root, 'src/common/useHashPage.ts');
    const legacy = `
function notifyHostPrototypeRouteInfo(
    pages: Array<{ id: string; title: string }>, defaultPageId: string, activePageId: string, pageTree: Array<{ id: string }>,
) {
    if (
        pages.length === 0
        || typeof window === 'undefined'
        || window.parent === window
    ) {
        return;
    }
    window.parent.postMessage({
        type: 'AXHUB_PROTOTYPE_ROUTE_INFO', pages, pageTree, defaultPageId, activePageId,
    }, '*');
}
export function notify() { notifyHostPrototypeRouteInfo([{ id: 'dashboard', title: 'Dashboard' }], 'dashboard', 'dashboard', [{ id: 'dashboard' }]); }`.replace(/\n/gu, '\r\n');
    writeFile(router, legacy);
    const annotationAsset = 'assets/axhub-annotation.global.js';
    const reader = 'window.AxhubAnnotation = {};';
    writeFile(path.join(root, 'node_modules/@axhub/annotation/dist/browser/axhub-annotation.global.js'), reader);

    const files = await buildExportHtmlStaticFiles({ projectRoot: root, sourceFile: entry, entryName: 'home',
      displayName: 'Home', group: 'prototypes', includePageDirectories: true });
    const read = (file: string) => files.find((item) => item.path === file)?.body.toString();
    expect(read(annotationAsset)).toBe(reader);
    expect(read('index.html')).toContain(`src="./${annotationAsset}"`);
    expect(read('index.html')).toContain('<div data-axhub-export-canvas>');

    const events: Array<{ type: string; detail: unknown }> = [];
    const window = {
      get parent() { return this; }, addEventListener() {}, setTimeout() {},
      dispatchEvent(event: typeof events[number]) { events.push(event); },
    };
    const context = { window, document: { body: {}, documentElement: {}, querySelector: () => null, createElement: () => ({}) },
      MutationObserver: class { observe() {} },
      ResizeObserver: class {},
      CustomEvent: class { constructor(readonly type: string, options: { detail: unknown }) { this.detail = options.detail; } readonly detail: unknown; },
    };
    runInNewContext(`${read('index.js')}\nUserComponent();`, context);
    expect(events).toMatchObject([{ type: 'axhub:prototype-route-info', detail: {
      pages: [{ id: 'dashboard', title: 'Dashboard' }], pageTree: [{ id: 'dashboard' }], defaultPageId: 'dashboard',
    } }]);
    expect(fs.readFileSync(router, 'utf8')).toBe(legacy);
  });

  it('loads Vite build when package resolution points at a CJS entry with dynamic exports', async () => {
    const root = createTempProject();
    writeFakeBuildToolchain(root);

    const result = await buildOnDemand(root, path.join(root, 'src', 'entry.tsx'));

    expect(result.jsCode).toContain('UserComponent');
    expect(result.jsCode).toContain('Hello');
  });

  it('uses the annotation-source markdown inlining plugin for export builds', async () => {
    const root = createTempProject();
    writeFakePackage(
      root,
      'vite',
      { main: 'index.cjs' },
      [
        'module.exports.defineConfig = (config) => config;',
        'Object.assign(module.exports, { mergeConfig: (config) => config });',
        'module.exports.build = async (config) => {',
        '  const pluginNames = (config.plugins || []).map((plugin) => plugin && plugin.name);',
        '  if (!pluginNames.includes("axhub-annotation-source-markdown")) {',
        '    throw new Error(`missing annotation source markdown plugin: ${pluginNames.join(",")}`);',
        '  }',
        '  return {',
        '    output: [{ type: "chunk", fileName: "entry.js", code: "var UserComponent = function Entry(){ return \\"Hello\\"; };" }],',
        '  };',
        '};',
        '',
      ].join('\n'),
    );
    writeFakePackage(
      root,
      '@vitejs/plugin-react',
      { type: 'module', main: 'index.js' },
      'export default function react() { return { name: "fake-react" }; }\n',
    );
    writeFakePackage(
      root,
      '@tailwindcss/vite',
      { type: 'module', main: 'index.js' },
      'export default function tailwindcss() { return { name: "fake-tailwind" }; }\n',
    );

    const result = await buildOnDemand(root, path.join(root, 'src', 'entry.tsx'));

    expect(result.jsCode).toContain('UserComponent');
  });

  it('works from a plain tsx process where Vite resolves to its CJS entry', () => {
    const root = createTempProject();
    const scriptPath = path.join(root, 'run-on-demand-build.ts');
    writeFile(scriptPath, [
      `import { buildOnDemand } from ${JSON.stringify(pathToFileImport(path.resolve(repoRoot, 'src/server/onDemandBuild.ts')))};`,
      'void (async () => {',
      `  const result = await buildOnDemand(${JSON.stringify(root)}, ${JSON.stringify(path.join(root, 'src', 'entry.tsx'))});`,
      '  if (!result.jsCode.includes("Hello")) throw new Error("missing built component text");',
      '})();',
      '',
    ].join('\n'));

    const result = spawnSync(process.execPath, ['--import', 'tsx', scriptPath], {
      cwd: repoRoot,
      encoding: 'utf8',
    });

    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
  }, 20_000);
});

function pathToFileImport(filePath: string) {
  return `file://${filePath}`;
}
