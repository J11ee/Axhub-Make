# CUST-018 原型版本按钮未提交变更徽标

- 模块：管理端预览工具栏、版本管理
- 类型：新增
- 状态：已实现
- 首次提出日期：2026-11-24
- 首次实施日期：2026-11-24
- 最近更新日期：2026-11-24

## 原始需求和原生行为

预览工具栏右侧常驻「版本」按钮，用于展开原型的 Git 版本历史与未提交变更弹窗。原生行为下，外侧版本的 Git 分支图标始终保持静态，无法直接获知当前原型是否存在未提交变更及变更数量，必须手动点击展开后才能从面板内查看。

用户提出需求：当前原型文件如果存在未提交的变更时，在外侧版本的 icon 处显示红色徽标，包含对应数量，最多显示至 99+。

采用 P0 原有能力复用 + P4 局部视图扩展：
- 复用 `VersionManager.tsx` 中的 `getGitTargetPath(item)` 目标路径解析能力；
- 复用现有 `apiService.getGitWorkspaceStatus` 接口按当前原型作用域查询的 `changedFilesCount`；
- 扩展 `VersionManagerContent` 支持 `onWorkspaceStatusChange` 状态联动，在弹窗内提交、恢复或刷新时实时向外侧同步；
- 纯展示层增强，不改变底层 Git 操作逻辑与数据结构。

## 实际实现

1. **路径与数据获取**：
   - 从 `VersionManager.tsx` 导出 `getGitTargetPath`，供外侧根据当前原型 `ItemData` 准确获取 Git 作用域路径；
   - `PrototypeVersionPopover.tsx` 挂载及切换原型时调用 `apiService.getGitWorkspaceStatus({ path: targetPath }, projectScope)`，计算未提交文件变更数；
   - 增加窗口获取焦点（`window.focus`）静默刷新机制，保证在外部编辑器保存变更后返回浏览器能及时更新徽标。

2. **徽标表现与封顶**：
   - 提取 `resolveUncommittedChangeCount` 计算变更数量，无未提交变更或非 Git 仓库时返回 0，不显示徽标；
   - 提取 `formatBadgeCount` 格式化徽标文本：数值小于等于 0 时不显示；大于 99 时封顶显示为 `99+`；其余显示具体数值；
   - 徽标采用语义类 `bg-destructive text-destructive-foreground`，绝对定位在 `<GitBranch />` 图标右上角，圆角胶囊设计且设置 `pointer-events-none`。

3. **双向实时同步**：
   - `VersionManagerContent` 新增可选属性 `onWorkspaceStatusChange`，在内部加载、分支切换、保存为版本（commit）、恢复版本（restore）时将最新状态通知上层，使弹窗内外状态实时一致。

## 关联路径

- `src/index/components/PrototypeVersionPopover.tsx`
- `src/index/components/PrototypeVersionPopover.test.ts`
- `src/index/components/VersionManager.tsx`

## 实施与变更记录

- 2026-11-24 实现当前原型未提交变更徽标展示：外侧 Git 图标右上角红底白字徽标、99+ 数量封顶、弹窗内外状态联动与单测。未提交。

## 历史证据

需求来自用户对话指示及标注截图（从弹窗内的「5 项更改」指向外侧版本按钮分支图标）。实现依托 CUST-017 原生 Git 工作区状态接口与原型作用域过滤。

## 上游升级影响

核对 `PrototypeVersionPopover.tsx` 及 `VersionManager.tsx` 的调用参数。本次改动保留原有 `aria-label="版本"` 和标签类名，对旧调用方及预览结构完全向后兼容。

## 启停与回退

纯前端展示改动。未启用 Git 或工作区无变更时完全不展示徽标；回退时还原 `PrototypeVersionPopover.tsx` 及 `VersionManager.tsx` 即可恢复原有无徽标静态按钮。

## 验证与遗留

- `PrototypeVersionPopover.test.ts` 5 项测试全部通过，覆盖 0 变更、多项变更、99+ 封顶、路径解析导出及源码标记结构；
- `VersionCollaborationPanel.source.test.ts` 16 项测试全部通过；
- `src/server/__tests__/projects-git-api.test.ts` 11 项端到端 Git API 测试全部通过；
- `node scripts/check-customizations.mjs` 检查通过。
