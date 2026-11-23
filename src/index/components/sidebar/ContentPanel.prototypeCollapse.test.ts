import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, expect, it, vi } from 'vitest';
import ContentPanel from './ContentPanel';
import type { ItemData } from '../../types';

vi.mock('./OpenInDropdown', () => ({ default: () => null }));
vi.mock('@/components/ui/dropdown-menu', () => ({
    DropdownMenu: ({ children }: React.PropsWithChildren) => children,
    DropdownMenuTrigger: ({ children }: React.PropsWithChildren) => children,
    DropdownMenuContent: ({ children }: React.PropsWithChildren) => children,
    DropdownMenuItem: (props: object) => React.createElement('test-menu-item', props),
    DropdownMenuLabel: () => null,
    DropdownMenuSeparator: () => null,
    DropdownMenuSub: () => null,
    DropdownMenuSubContent: () => null,
    DropdownMenuSubTrigger: () => null,
}));

afterEach(() => vi.unstubAllGlobals());

it('collapses folders independently of the prototype tree and page branches', () => {
    vi.stubGlobal('window', globalThis);
    vi.stubGlobal('document', new EventTarget());
    const prototype: ItemData = {
        name: 'example', displayName: 'Example prototype', jsUrl: '', specUrl: '',
        pages: [
            { id: 'folder-page', title: 'Folder page' },
            { id: 'parent-page', title: 'Parent page' },
            { id: 'child-page', title: 'Child page' },
        ],
        pageTree: [
            { kind: 'group', id: 'outer', title: 'Outer folder', children: [
                { kind: 'group', id: 'inner', title: 'Inner folder', children: [
                    { kind: 'page', id: 'folder-page' },
                ] },
            ] },
            { kind: 'page', id: 'parent-page', children: [{ kind: 'page', id: 'child-page' }] },
        ],
    };
    const onItemClick = vi.fn();
    const onPrototypePageSelect = vi.fn();
    const props = {
        activeTab: 'prototype', activeProjectId: null, projectTitle: 'Project', projects: [],
        resourceWriteCapabilities: {}, items: [prototype], selectedItem: prototype,
        selectedPrototypePageId: 'folder-page', searchText: '',
        tree: [{ id: 'example', kind: 'item', title: prototype.displayName, itemKey: 'prototypes/example' }],
        onItemClick, onPrototypePageSelect,
    } as React.ComponentProps<typeof ContentPanel>;
    let renderer!: ReactTestRenderer;
    act(() => { renderer = create(React.createElement(ContentPanel, props)); });
    try {
        const clickArrow = (label: string) => {
            act(() => renderer.root.findByProps({ 'aria-label': label }).props.onClick({
                stopPropagation() {},
            }));
        };
        const visible = (title: string) => renderer.root.findAllByProps({ title }).length > 0;
        clickArrow('展开Parent page子页');
        expect(visible('Folder page')).toBe(true);
        expect(visible('Child page')).toBe(true);

        expect(renderer.root.findByProps({ 'aria-label': '折叠原型' }).props.className.split(' '))
            .toContain('pointer-events-auto');
        clickArrow('折叠原型');
        expect(visible('Outer folder')).toBe(false);
        expect(visible('Parent page')).toBe(false);
        clickArrow('展开原型');
        expect(visible('Folder page')).toBe(true);
        expect(visible('Child page')).toBe(true);

        const collapseFolders = renderer.root.find((node) => node.type === 'test-menu-item'
            && React.Children.toArray(node.props.children).includes('折叠所有文件夹'));
        expect(collapseFolders.props.disabled).toBe(false);
        act(() => collapseFolders.props.onSelect());
        expect(visible('Outer folder')).toBe(true);
        expect(visible('Inner folder')).toBe(false);
        expect(visible('Child page')).toBe(true);
        clickArrow('展开Outer folder');
        expect(visible('Inner folder')).toBe(true);
        expect(visible('Folder page')).toBe(false);
        expect(onItemClick).not.toHaveBeenCalled();
        expect(onPrototypePageSelect).not.toHaveBeenCalled();
    } finally {
        act(() => renderer.unmount());
    }
});

it('keeps prototype item title green when any page under the prototype is open', () => {
    vi.stubGlobal('window', globalThis);
    vi.stubGlobal('document', new EventTarget());
    const prototype: ItemData = {
        name: 'example', displayName: 'Example prototype', jsUrl: '', specUrl: '',
        pages: [
            { id: 'page-1', title: 'Page 1' },
            { id: 'page-2', title: 'Page 2' },
        ],
        pageTree: [
            { kind: 'page', id: 'page-1' },
            { kind: 'page', id: 'page-2' },
        ],
    };
    const onItemClick = vi.fn();
    const onPrototypePageSelect = vi.fn();
    const props = {
        activeTab: 'prototype', activeProjectId: null, projectTitle: 'Project', projects: [],
        resourceWriteCapabilities: {}, items: [prototype], selectedItem: prototype,
        selectedPrototypePageId: 'page-2', searchText: '',
        tree: [{ id: 'example', kind: 'item', title: prototype.displayName, itemKey: 'prototypes/example' }],
        onItemClick, onPrototypePageSelect,
    } as React.ComponentProps<typeof ContentPanel>;
    let renderer!: ReactTestRenderer;
    act(() => { renderer = create(React.createElement(ContentPanel, props)); });
    try {
        const findSpanByTitle = (title: string) => renderer.root.findAll((node) => node.type === 'span' && node.props.title === title);
        const spans = findSpanByTitle('Example prototype');
        expect(spans.length).toBeGreaterThan(0);
        const titleSpan = spans[0];
        expect(titleSpan.props.className).toContain('text-emerald-600');
        expect(titleSpan.props.className).toContain('dark:text-emerald-400');
        expect(titleSpan.props.className).toContain('font-medium');

        const pageSpans = findSpanByTitle('Page 2');
        expect(pageSpans.length).toBeGreaterThan(0);
        expect(pageSpans[0].props.className).toContain('text-emerald-600');

        // 折叠原型树后，原型标题文本依然常驻绿色
        const collapseButton = renderer.root.findByProps({ 'aria-label': '折叠原型' });
        act(() => collapseButton.props.onClick({ stopPropagation() {} }));
        const foldedSpans = findSpanByTitle('Example prototype');
        expect(foldedSpans[0].props.className).toContain('text-emerald-600');

        const otherProps = {
            ...props,
            selectedItem: null,
            selectedPrototypePageId: null,
        };
        act(() => renderer.update(React.createElement(ContentPanel, otherProps)));
        const unselectedSpans = findSpanByTitle('Example prototype');
        expect(unselectedSpans[0].props.className).not.toContain('text-emerald-600');
    } finally {
        act(() => renderer.unmount());
    }
});
