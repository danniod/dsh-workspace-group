# DSH 工作组空间插件 · 文档说明

本目录是 `dsh-workspace-group` 插件的设计与工程化文档。插件目标是把 DeepSeek Harness（DSH）散落在 `~/Downloads` 等位置的工作区收拢到用户可控的「工作组空间」中，并提供统一的创建入口与批量管理面板。

## 已确认决策（本轮访谈结论）

| 决策项 | 结论 |
| --- | --- |
| 交付范围 | 文档先行；已按文档进入实现（v0.1.0，v0.2.0 新增侧栏「按工作组空间 / 按工作组空间树」分组，见 [`P0-实测结论.md`](./P0-实测结论.md)） |
| 统一群组按钮 | **统一入口替换**：侧栏「新建工作区」替换为「新建工作组空间」；工作区总栏与工作组列表的创建按钮共用同一创建流程（总栏用默认组空间，列表项用对应组空间路径） |
| 原生 UI 集成 | **插件覆盖内置 UI**：通过 `dsh.client` 客户端模块 + `cordis.patch.yml` + `ctx.directoryPicker` seam 覆盖内置入口，不修改 DSH 本体源码 |
| CI / npm 发布 | **GitHub Actions + npm Trusted Publishing（OIDC）** 发布到 npm 官方源，不使用长期 `NPM_TOKEN` |

## 文档索引

| 文档 | 内容 |
| --- | --- |
| [01-需求规格.md](./01-需求规格.md) | 背景痛点、术语、功能需求 FR-01～FR-10、非目标、可度量验收标准 |
| [02-架构设计.md](./02-架构设计.md) | DSH 插件机制核实要点、分层架构、数据模型、关键流程、与 `workspaceRegistry` 的桥接约束 |
| [03-交互与UI规范.md](./03-交互与UI规范.md) | 统一入口、创建弹窗、管理面板、二次确认矩阵、样式与可访问性 |
| [04-接口契约.md](./04-接口契约.md) | `Config`、Host 服务、HTTP 路由、Client slot、持久化与错误码契约 |
| [05-工程化与发布.md](./05-工程化与发布.md) | TypeScript/JavaScript 包结构、`dsh.bundle` + `dsh.client` 清单、本地安装验证、git init、MIT、CI 与 npm OIDC 发布 |
| [06-实施与验收.md](./06-实施与验收.md) | 实施阶段、测试策略、验收清单、需在目标 DSH 版本实测确认的清单 |
| [P0-实测结论.md](./P0-实测结论.md) | DSH 0.3.0-rc.4 实测事实、v0.1.0 实现决策与已知限制 |

## 标记约定

- **【已核实】**：依据 DSH 官方文档或官方仓库源码确认的机制，文末附来源链接。
- **【设计约定】**：本插件自定的数据模型、接口与文案，需与实现保持一致。
- **【待实测】**：依赖具体 DSH 版本的槽位名、patch row id 或内置 UI 行为，实施 P0 阶段必须核对，不得凭猜测编码。

## 主要参考（官方）

- [Your first plugin](https://dsh-docs.pages.dev/docs/user/develop/basic/index.html) / [Plugin configuration](https://dsh-docs.pages.dev/docs/user/develop/basic/config.html) / [Package and install a plugin](https://dsh-docs.pages.dev/docs/user/develop/basic/publish.html)
- [Services and dependencies](https://dsh-docs.pages.dev/docs/user/develop/framework/service.html) / [Web Client Slots](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/master/docs/subsystems/slots.md) / [Web UI style reference](https://dsh-docs.pages.dev/docs/web-styling.html)
- [Workspaces](https://dsh-docs.pages.dev/docs/subsystems/workspace.html) / [Client Modules](https://dsh-docs.pages.dev/docs/subsystems/client-modules.html) / [HTTP Server](https://dsh-docs.pages.dev/docs/subsystems/web-server.html) / [Extension plugin shapes](https://dsh-docs.pages.dev/docs/cookbook/extension-cookbook.html)
- [dsh-host-directory-picker/src/index.ts](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/master/packages/host/directory-picker/src/index.ts) / [dsh-client-ui-workspace/README.md](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/master/packages/client/ui-workspace/README.md) / [dsh-package-manifest/README.md](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/master/packages/util/package-manifest/README.md)
- [npm Trusted publishing](https://docs.npmjs.com/trusted-publishers)

DSH 当前版本（文档生成依据）为 0.2.x 系列；发布包前请以目标 DSH 版本的 `SlotMap`、`cordis.patch.yml` 与 `ctx.workspaceRegistry` 签名复核一次。
