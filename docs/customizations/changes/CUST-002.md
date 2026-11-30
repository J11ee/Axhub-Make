# CUST-002 侧栏的多级原型页面树

- 模块：客户端原型路由与管理端内容树
- 类型：扩展原生消息和渲染
- 状态：已实现
- 首次可追溯的需求：2026-11-11
- 最近更新：2026-11-27

## 原始需求和原生行为

用户需要在 Make 侧栏复现 Axure 原型的多级页面目录，包括父页、子页与通用弹窗。原型内部沿用 Axure 的菜单。上游已有 `defineHashPageRoute`、平面页面清单及 `group` 单级邻接分组，管理端经 `AXHUB_PROTOTYPE_ROUTE_INFO` 获取路由。

## 实际实现

`defineHashPageRoute` 接受可选 `pageTree` 并通过现有消息发送。管理端在接收边界核对页面 ID、去重、过滤不合法的分组，并把树中漏掉的有效页面补在顶层。`IndexPage` 把树写入当前原型项，`ContentPanel` 递归显示，自动展开当前页祖先，并保留既有预览跳转和拖动页面作为 AI 上下文的入口。旧原型没有有效的树时沿用 `group` 分组和平面路由。页面树来自原型声明，资源目录树的排序和存储沿用原有路径。

## 关联路径

- `client/src/common/useHashPage.ts`
- `client/tests/useHashPage-route.test.ts`
- `src/index/app/index-page/useIndexPagePreviewActions.tsx`
- `src/index/app/IndexPage.tsx`
- `src/index/types.ts`
- `src/index/components/sidebar/ContentPanel.tsx`
- `src/index/components/sidebar/ContentPanel.source.test.ts`
- `src/index/components/sidebar/prototypePageGroups.ts`
- `src/index/components/sidebar/prototypePageGroups.test.ts`
- `client/scripts/sync-project-metadata.mjs`
- `client/tests/metadata-sync.test.ts`
- `src/common/prototypePageTree.ts`
- `src/dev-template/exportPageDirectories.ts`
- `src/index/services/projectResources.ts`
- `src/index/services/projectResources.test.ts`
- `src/server/__tests__/projects-api.test.ts`
- `src/server/managementApi.entries.ts`
- `src/server/projectCore/project-metadata.ts`

## 历史证据

基线 `45b7c6e`、当前路由及分组实现和测试共同证实该功能。Codex 的实施记录显示宿主侧曾直接修改源码仓库，两份原型路由也使用了现行协议，详见 [历史审计](../LEGACY_AUDIT.md)。

Antigravity 后续基于同一份 Axure 导出实现了第二个路由样例。曾讨论使用本地 `customPageTree` 允许页面拖拽重排，实施时保留了将页面拖入 AI 上下文的行为。覆盖与重排状态为「已讨论未实施」。

## 上游升级影响

这一改造横跨客户端模板与管理端消息契约。检查发送方、归一化逻辑、`ItemData`、旧原型、默认页、当前页同步、展开状态和拖放上下文。上游提供页面层级能力时比较配置格式、既有项目兼容和预览路由。

## 验证与遗留

2026-11-16 的 `prototypePageGroups.test.ts` 4 项、从 `client/` 运行的 `useHashPage-route.test.ts` 10 项，以及管理端源码断言通过。当前仓库自带的原型入口中未找到使用 `pageTree` 的声明。实际原型的 iframe（嵌入式预览）消息、树展开及跳页仍待浏览器验收。

## 2026-11-27 资源加载时保留多级目录

「AI 个人助理 App」的 42 个页面仍在原型路由中，项目生成的元数据只有平面页面清单。Make 在首次加载和画布刷新时使用资源接口数据，所以多级目录依赖预览上报，刷新可以覆盖已收到的树。

- `client/scripts/sync-project-metadata.mjs` 提取 `defineHashPageRoute` 中直接声明的多级目录并写入生成的元数据。当前 `cop_agent_app/scripts/sync-project-metadata.mjs` 已同步此改动并重新生成项目元数据。
- `src/common/prototypePageTree.ts` 提供服务端元数据和原有预览消息共用的目录归一化。服务端从 `src/server/projectCore/project-metadata.ts` 读取后随资源接口返回，`src/server/managementApi.entries.ts` 同步兼容接口，`src/index/services/projectResources.ts` 保留至管理端原型模型。
- `pageTree` 为可选字段。旧项目和动态声明仍可由预览上报页面树，缺少树时保留现有单级分组和平面列表。如果旧项目需要预览启动前展示声明的多级目录，更新同步脚本后重新生成元数据。

验证涉及 `client/tests/metadata-sync.test.ts`、`src/server/__tests__/projects-api.test.ts`、`src/index/services/projectResources.test.ts` 和原有侧栏测试。管理端与接口测试 203 项通过。客户端两套测试 37 项通过，模板说明的基线文本比较在当前 Windows CRLF 检出中失败，页面树提取和路由测试均通过。当前项目的 `npm run metadata:sync` 成功。 本地管理端构建及重启通过，实际项目资源接口与兼容接口均返回两个分组和全部 42 个子页面。 浏览器侧栏和刷新由用户自行验收。

回退时撤销提交 `ce1fd9c` 对应的代码差异，恢复项目里的同步脚本，用原脚本重新生成项目元数据，并重新构建和启动管理端。
