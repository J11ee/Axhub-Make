import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { execGit } from './managementApi.git.ts';
import { isResolvedProjectPathSafe } from './managementApi.projectRegistry.ts';

const sourceExtensions = /\.[cm]?[jt]sx?$/iu;
const extensions = ['.ts', '.tsx', '.js', '.jsx', '.mts', '.mjs', '.json', '.css', '.scss', '.less', '.svg'];
function sourceSignature(node: ts.Node, excluded?: ReadonlySet<ts.Node>): string {
  if (excluded?.has(node)) return '';
  if (ts.isJsxExpression(node) && !node.expression) return '';
  if (ts.isJsxText(node)) {
    const lines = node.text.split(/\r?\n/u);
    const text = lines.map((line, index) => {
      if (index !== 0) line = line.trimStart();
      if (index !== lines.length - 1) line = line.trimEnd();
      return line;
    }).filter(Boolean).join(' ');
    return text ? JSON.stringify([node.kind, text]) : '';
  }
  const children: string[] = [];
  ts.forEachChild(node, (child) => { children.push(sourceSignature(child, excluded)); });
  const value = ts.isStringLiteral(node) ? node.text : ts.isVariableDeclarationList(node)
    ? node.flags & ts.NodeFlags.BlockScoped : node.kind < ts.SyntaxKind.FirstNode ? node.getText() : undefined;
  return JSON.stringify([node.kind, value]) + '{' + children.join('') + '}';
}

function cssSignature(text: string) {
  const strings: string[] = [];
  return text.replace(/(["'])(?:\\.|(?!\1).)*\1|\/\*[\s\S]*?\*\//gu, (token, quote) =>
    quote ? '\0' + (strings.push(token) - 1) + '\0' : '')
    .replace(/\s*[{};,]\s*|\s+/gu, (token) => token.trim() || ' ')
    .replace(/([;{])([\w-]+)\s*:\s*/gu, '$1$2:')
    .replace(/;\}/gu, '}').trim()
    .replace(/\0(\d+)\0/gu, (_, index) => strings[Number(index)]);
}

interface ReleasePage {
  id: string;
  title: string;
  group?: string;
  definition: string;
  dependencies: Set<string>;
}

interface ReleaseSource {
  name?: string;
  files: Map<string, string | Buffer>;
  pages: Map<string, ReleasePage>;
  globalFiles: Map<string, string | Buffer>;
}

function isString(node: ts.Node | undefined): node is ts.StringLiteralLike {
  return !!node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node));
}

function property(node: ts.ObjectLiteralExpression, name: string) {
  const match = node.properties.find((item): item is ts.PropertyAssignment =>
    ts.isPropertyAssignment(item) && (ts.isIdentifier(item.name) || ts.isStringLiteral(item.name)) && item.name.text === name);
  return match?.initializer;
}

export async function readReleaseSource(root: string, entry: string, prototypeDir: string, commit: string): Promise<ReleaseSource> {
  const { stdout } = await execGit(['ls-tree', '-rz', '--name-only', commit], root);
  return readReleaseSourceFromFiles(root, entry, prototypeDir, new Set(stdout.split('\0').filter(Boolean)));
}

export function readReleaseSourceFromFiles(root: string, entry: string, prototypeDir: string, trackedPaths?: ReadonlySet<string>): ReleaseSource {
  const files = new Map<string, string | Buffer>();
  const pages = new Map<string, ReleasePage>();
  const graph = new Map<string, Set<string>>();
  const modules = new Map<string, ts.SourceFile>();
  const pageFiles = new Map<string, Set<string>>();
  const pageConditions = new Map<string, ts.Node[]>();
  const routedNodes = new Map<string, Map<ts.Node, string[]>>();
  const aliasRoot = path.join(root, 'src');
  const relative = (file: string) => path.relative(root, file).split(path.sep).join('/');
  const isAllowed = (file: string) => !file.startsWith('../')
    && (!file.startsWith('src/prototypes/') || file.startsWith(prototypeDir + '/'));
  function resolve(from: string, specifier: string) {
    const clean = specifier.split(/[?#]/u)[0];
    const base = clean.startsWith('@/') ? path.join(aliasRoot, clean.slice(2))
      : clean.startsWith('.') ? path.resolve(root, path.dirname(from), clean)
        : clean.startsWith('/') && !clean.startsWith('//') ? path.resolve(root, '.' + clean) : undefined;
    if (!base) return;
    const candidates = [base, ...extensions.map((ext) => base + ext),
      ...extensions.map((ext) => path.join(base, 'index' + ext))];
    if (clean.startsWith('/') && !clean.startsWith('//')) candidates.push(path.join(root, 'public', clean));
    if (base.endsWith('.js')) candidates.push(base.slice(0, -3) + '.ts', base.slice(0, -3) + '.tsx');
    return candidates.map(relative).find((file) => {
      if (!isAllowed(file)) return false;
      if (trackedPaths) return trackedPaths.has(file);
      const absolute = path.join(root, file);
      const stat = fs.lstatSync(absolute, { throwIfNoEntry: false });
      return stat?.isSymbolicLink() || (stat?.isFile() && isResolvedProjectPathSafe(root, absolute));
    });
  }
  function scan(file: string) {
    if (files.has(file)) return;
    const absolute = path.join(root, file);
    const properties = fs.lstatSync(absolute, { throwIfNoEntry: false });
    if (properties?.isSymbolicLink()) {
      files.set(file, fs.readlinkSync(absolute));
      return;
    }
    if (!properties?.isFile()) return;
    const content = fs.readFileSync(absolute);
    const dependencies = new Set<string>();
    graph.set(file, dependencies);
    const add = (specifier: string) => {
      const target = resolve(file, specifier);
      if (target) dependencies.add(target);
      return target;
    };
    if (sourceExtensions.test(file)) {
      const source = ts.createSourceFile(file, content.toString('utf8'), ts.ScriptTarget.Latest, true);
      modules.set(file, source);
      files.set(file, sourceSignature(source));
      const imports = new Map<string, string>();
      function visit(node: ts.Node) {
        if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && isString(node.moduleSpecifier)) {
          const target = add(node.moduleSpecifier.text);
          if (target && ts.isImportDeclaration(node) && node.importClause) {
            const { name, namedBindings } = node.importClause;
            if (name) imports.set(name.text, target);
            if (namedBindings && ts.isNamedImports(namedBindings)) {
              for (const element of namedBindings.elements) imports.set(element.name.text, target);
            }
          }
        }
        if (ts.isCallExpression(node) && isString(node.arguments[0])
          && (node.expression.kind === ts.SyntaxKind.ImportKeyword
            || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) add(node.arguments[0].text);
        if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'URL'
          && isString(node.arguments?.[0])) add(node.arguments[0].text);
        if (ts.isJsxAttribute(node) && ['src', 'href', 'poster'].includes(node.name.getText(source))
          && isString(node.initializer)) add(node.initializer.text);
        ts.forEachChild(node, visit);
      }
      visit(source);
      function routeIds(condition: ts.Expression): string[] {
        if (ts.isParenthesizedExpression(condition)) return routeIds(condition.expression);
        if (!ts.isBinaryExpression(condition)) return [];
        const operator = condition.operatorToken.kind;
        if (operator === ts.SyntaxKind.AmpersandAmpersandToken || operator === ts.SyntaxKind.BarBarToken) {
          return [...routeIds(condition.left), ...routeIds(condition.right)];
        }
        if (operator !== ts.SyntaxKind.EqualsEqualsEqualsToken && operator !== ts.SyntaxKind.EqualsEqualsToken) return [];
        const candidate = isString(condition.left) ? condition.left : condition.right;
        return isString(candidate) ? [candidate.text] : [];
      }
      // Map imported components and helpers in a route branch to its page ID.
      function visitConditions(node: ts.Node) {
        const condition = ts.isConditionalExpression(node) ? node.condition
          : ts.isIfStatement(node) ? node.expression
            : ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ? node.left : undefined;
        const body = ts.isConditionalExpression(node) ? node.whenTrue
          : ts.isIfStatement(node) ? node.thenStatement
            : ts.isBinaryExpression(node) ? node.right : undefined;
        const ids = condition ? routeIds(condition) : ts.isCaseClause(node) && isString(node.expression) ? [node.expression.text] : [];
        if (ids.length) {
          const targets = new Set<string>();
          function collect(child: ts.Node) {
            if (ts.isIdentifier(child)) {
              const target = imports.get(child.text);
              if (target) targets.add(target);
            }
            ts.forEachChild(child, collect);
          }
          collect(body ?? node);
          for (const id of new Set(ids)) {
            const accumulated = pageFiles.get(id) ?? new Set<string>();
            for (const target of targets) accumulated.add(target);
            pageFiles.set(id, accumulated);
            const conditions = pageConditions.get(id) ?? [];
            conditions.push(node);
            pageConditions.set(id, conditions);
          }
          const routed = routedNodes.get(file) ?? new Map();
          const hasFallback = ts.isIfStatement(node) ? !!node.elseStatement
            : ts.isConditionalExpression(node) && node.whenFalse.kind !== ts.SyntaxKind.NullKeyword;
          routed.set(hasFallback && body ? body : node, ids);
          routedNodes.set(file, routed);
        }
        ts.forEachChild(node, visitConditions);
      }
      visitConditions(source);
    } else {
      const text = content.toString('utf8');
      if (/\.(?:css|scss|less)$/iu.test(file)) {
        for (const match of text.matchAll(/(?:url\(\s*|@import\s+)['"]?([^\s)'";]+)/gu)) add(match[1]);
        files.set(file, cssSignature(text));
      } else if (file.endsWith('.json')) {
        try {
          files.set(file, JSON.stringify(JSON.parse(text.replace(/^\uFEFF/u, ''))));
        } catch {
          files.set(file, content);
        }
      } else files.set(file, content);
    }
    for (const dependency of dependencies) scan(dependency);
  }
  entry = entry.split(path.sep).join('/');
  scan(entry);

  const definitions = new Map<string, Set<ts.Node>>();
  function initializer(expression: ts.Expression, file: string) {
    if (ts.isIdentifier(expression)) {
      const binding = expression.text;
      const source = modules.get(file);
      return source?.statements
        .filter(ts.isVariableStatement).flatMap((statement) => statement.declarationList.declarations)
        .find((declaration) => ts.isIdentifier(declaration.name) && declaration.name.text === binding)?.initializer;
    }
    return expression;
  }
  function addPages(route: ts.CallExpression, file: string) {
    const expression = initializer(route.arguments[0], file);
    if (!expression || !ts.isArrayLiteralExpression(expression)) return;
    const routeDefinitions = definitions.get(file) ?? new Set<ts.Node>();
    definitions.set(file, routeDefinitions);
    routeDefinitions.add(expression);
    for (const node of expression.elements) {
      if (!ts.isObjectLiteralExpression(node)) continue;
      const id = property(node, 'id');
      const title = property(node, 'title');
      const group = property(node, 'group');
      if (!isString(id) || !isString(title)) continue;
      pages.set(id.text, { id: id.text, title: title.text, ...(isString(group) ? { group: group.text } : {}),
        definition: JSON.stringify(node.properties.filter((item) => item.name?.getText() !== 'title')
          .map((item) => sourceSignature(item))),
        dependencies: new Set() });
    }
    const config = route.arguments[1] && initializer(route.arguments[1], file);
    const tree = config && ts.isObjectLiteralExpression(config) && property(config, 'pageTree');
    if (!tree) return;
    const root = initializer(tree, file);
    if (!root || !ts.isArrayLiteralExpression(root)) return;
    routeDefinitions.add(root);
    function visitTree(node: ts.ArrayLiteralExpression, parent: string[]) {
      for (const [position, item] of node.elements.entries()) {
        if (!ts.isObjectLiteralExpression(item)) continue;
        const id = property(item, 'id');
        if (!isString(id)) continue;
        const title = property(item, 'title');
        const ancestry = [...parent, id.text, isString(title) ? title.text : '', String(position)];
        const page = pages.get(id.text);
        if (page) page.definition += JSON.stringify(ancestry);
        const children = property(item, 'children');
        if (children && ts.isArrayLiteralExpression(children)) visitTree(children, ancestry);
      }
    }
    visitTree(root, []);
  }

  for (const [file, source] of modules) {
    if (!file.startsWith(prototypeDir + '/')) continue;
    function visit(node: ts.Node) {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)
        && node.expression.text === 'defineHashPageRoute' && node.arguments[0]) addPages(node, file);
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  const name = modules.get(entry)?.text.match(/^\s*\/\*\*[\s\S]*?@name[ \t]+([^\r\n*]+)/u)?.[1].trim();
  if (!pages.size) {
    pages.set('default', { id: 'default', title: name || path.basename(prototypeDir),
      definition: '', dependencies: new Set() });
  }
  const bySlug = (name: string) => name.toLowerCase().replace(/[^a-z\d]/gu, '');
  const ownedFiles = new Set<string>();
  for (const page of pages.values()) {
    const linked = pageFiles.get(page.id) ?? new Set<string>();
    page.definition += (pageConditions.get(page.id) ?? []).map((node) => sourceSignature(node)).join('');
    for (const file of modules.keys()) {
      if (file.includes('/pages/') && bySlug(path.basename(file, path.extname(file))) === bySlug(page.id)) linked.add(file);
    }
    function visit(file: string) {
      if (page.dependencies.has(file)) return;
      page.dependencies.add(file);
      for (const child of graph.get(file) ?? []) visit(child);
    }
    for (const file of linked) visit(file);
    for (const file of page.dependencies) ownedFiles.add(file);
  }
  const globalFiles = new Map<string, string | Buffer>();
  for (const [file, value] of files) {
    if (ownedFiles.has(file)) continue;
    const source = modules.get(file);
    const excluded = definitions.get(file) ?? new Set<ts.Node>();
    for (const [node, ids] of routedNodes.get(file) ?? []) {
      if (ids.some((id) => pages.has(id))) excluded.add(node);
    }
    globalFiles.set(file, source && excluded.size ? sourceSignature(source, excluded) : value);
  }
  return { name, files, pages, globalFiles };
}

export function diffReleaseSource(before: ReleaseSource | undefined, after: ReleaseSource) {
  function changed(leftMap: ReleaseSource['files'] | undefined, rightMap: ReleaseSource['files'], file: string) {
    const left = leftMap?.get(file);
    const right = rightMap.get(file);
    return Buffer.isBuffer(left) && Buffer.isBuffer(right) ? !left.equals(right) : left !== right;
  }
  const files = [...new Set([...(before?.files.keys() ?? []), ...after.files.keys()])]
    .filter((file) => changed(before?.files, after.files, file));
  const changedFiles = new Set(files);
  const globallyChanged = files.some((file) => changed(before?.globalFiles, after.globalFiles, file));
  const prototypeChanges = [...new Set([...(before?.pages.keys() ?? []), ...after.pages.keys()])].flatMap((pageId) => {
    const left = before?.pages.get(pageId);
    const right = after.pages.get(pageId);
    const title = right?.title ?? left!.title;
    const edited = left && right && (globallyChanged || left.definition !== right.definition
      || [...left.dependencies, ...right.dependencies].some((file) => changedFiles.has(file)));
    const kind: 'add' | 'remove' | 'rename' | 'edit' | undefined = !left ? 'add' : !right ? 'remove'
      : left.title !== right.title ? 'rename' : edited ? 'edit' : undefined;
    return kind ? [{ pageId, title, kind, description: kind === 'rename' ? left!.title + ' → ' + title : '' }] : [];
  });
  return { files, prototypeChanges };
}
