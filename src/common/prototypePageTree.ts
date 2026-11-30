export type PrototypePageTreeNode =
    | { kind: 'group'; id: string; title: string; children: PrototypePageTreeNode[] }
    | { kind: 'page'; id: string; children?: PrototypePageTreeNode[] };

export function normalizePrototypePageTree(
  value: unknown,
  pages: readonly { id: string }[],
): PrototypePageTreeNode[] | undefined {
  const unusedPages = new Set(pages.map(({ id }) => id));
  const seenGroups = new Set<string>();

  function visit(nodes: unknown): PrototypePageTreeNode[] {
    if (!Array.isArray(nodes)) return [];
    const normalized: PrototypePageTreeNode[] = [];

    for (const node of nodes) {
      const id = typeof node?.id === 'string' ? node.id.trim() : '';
      if (node?.kind === 'page' && unusedPages.delete(id)) {
        const children = visit(node.children);
        normalized.push({ kind: 'page', id, ...(children.length ? { children } : {}) });
      } else if (node?.kind === 'group' && id && !seenGroups.has(id)) {
        const title = typeof node.title === 'string' ? node.title.trim() : '';
        if (!title) continue;
        seenGroups.add(id);
        const children = visit(node.children);
        if (children.length) normalized.push({ kind: 'group', id, title, children });
      }
    }
    return normalized;
  }

  const tree = visit(value);
  if (tree.length === 0) return undefined;
  for (const id of unusedPages) tree.push({ kind: 'page', id });
  return tree;
}
