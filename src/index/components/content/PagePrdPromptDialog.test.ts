import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, expect, it, vi } from 'vitest';
import { buildPrototypePageSegments } from '../sidebar/prototypePageGroups';
import PagePrdPromptDialog from './PagePrdPromptDialog';

vi.mock('@/components/ui/dialog', () => {
    const part = ({ children }: React.PropsWithChildren) => children;
    return { Dialog: part, DialogContent: part, DialogHeader: part, DialogFooter: part, DialogTitle: part, DialogDescription: part };
});

afterEach(() => vi.unstubAllGlobals());

it('selects rows independently and copies only checked pages, including collapsed descendants', async () => {
    const pages = buildPrototypePageSegments('prototypes/test', [
        { id: 'parent', title: '父页面' }, { id: 'child', title: '子页面' }, { id: 'other', title: '其他页面' },
    ], [
        { kind: 'group', id: 'folder', title: '外层文件夹', children: [
            { kind: 'page', id: 'parent', children: [
                { kind: 'group', id: 'nested', title: '内层文件夹', children: [{ kind: 'page', id: 'child' }] },
            ] },
        ] },
        { kind: 'page', id: 'other' },
    ]);
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('window', { location: { origin: 'http://localhost' } });
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const onClose = vi.fn();
    let renderer!: ReactTestRenderer;
    act(() => {
        renderer = create(React.createElement(PagePrdPromptDialog, {
            scope: { projectId: 'test', targetPath: 'prototypes/test' }, pages, onClose,
        }));
    });

    const button = (label: string) => renderer.root.findAllByType('button').find((node) =>
        node.props.title === label || node.props['aria-label'] === label || node.children.includes(label))!;
    const click = (label: string) => act(() => { button(label).props.onClick(); });
    const checkboxes = () => renderer.root.findAllByType('input');
    const checked = () => checkboxes().filter((node) => node.props.checked).map((node) => node.props['aria-label']);

    expect(checkboxes().map((node) => node.props['aria-label'])).toEqual(['勾选父页面', '勾选子页面', '勾选其他页面']);
    expect(button('选中当前项子级').props.disabled).toBe(true);
    click('其他页面');
    expect(button('不选当前项子级').props.disabled).toBe(true);
    click('父页面');
    expect(button('父页面').props['aria-pressed']).toBe(true);
    expect(button('其他页面').props['aria-pressed']).toBe(false);
    expect(checked()).toEqual([]);

    click('选中当前项子级');
    expect(checked()).toEqual(['勾选子页面']);
    click('全选');
    expect(checked()).toHaveLength(3);
    click('不选当前项子级');
    expect(checked()).toEqual(['勾选父页面', '勾选其他页面']);
    click('全不选');
    expect(button('复制 Prompt').props.disabled).toBe(true);

    click('外层文件夹');
    expect(button('外层文件夹').props['aria-pressed']).toBe(true);
    click('折叠外层文件夹');
    expect(checkboxes()).toHaveLength(1);
    act(() => { checkboxes()[0].props.onChange({ target: { checked: true } }); });
    expect(button('外层文件夹').props['aria-pressed']).toBe(true);
    click('不选当前项子级');
    expect(checked()).toEqual(['勾选其他页面']);
    click('选中当前项子级');
    act(() => { checkboxes()[0].props.onChange({ target: { checked: false } }); });
    await act(async () => { button('复制 Prompt').props.onClick(); });

    expect(writeText).toHaveBeenCalledOnce();
    const prompt = writeText.mock.calls[0][0];
    expect(prompt.match(/\$write-prd\b/g)).toHaveLength(1);
    expect(prompt).toContain('项目 ID：test。原型路径：src/prototypes/test/');
    expect(prompt).toContain('外层文件夹 / 父页面（页面 ID：parent）');
    expect(prompt).toContain('外层文件夹 / 父页面 / 内层文件夹 / 子页面（页面 ID：child）');
    expect(prompt).toContain('http://localhost/api/prototype-annotation/page-prd?projectId=test&targetPath=prototypes%2Ftest&pageId=parent');
    expect(prompt).toContain('http://localhost/api/prototype-annotation/page-prd?projectId=test&targetPath=prototypes%2Ftest&pageId=child');
    expect(prompt).toContain('向该页同一地址发送 PUT');
    expect(prompt).toContain('保留未变内容的原行、顺序和格式');
    expect(prompt).not.toContain('页面 ID：other');
    expect(prompt).toContain('templates/page-prd.md');
    expect(prompt).toContain('否则沿用项目默认 PRD 模板');
    expect(prompt).toContain('依据不足或相互冲突的内容格留空');
    expect(prompt).not.toContain('templates/prd.md');
    expect(prompt).not.toContain('.spec/spec.md');
    expect(onClose).toHaveBeenCalledOnce();
    act(() => renderer.unmount());
});
