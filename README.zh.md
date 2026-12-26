# dsh-workspace-group

[![CI](https://github.com/danniod/dsh-workspace-group/actions/workflows/ci.yml/badge.svg)](https://github.com/danniod/dsh-workspace-group/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/dsh-workspace-group.svg)](https://www.npmjs.com/package/dsh-workspace-group)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)
[![DSH 0.3.0-rc.5 verified](https://img.shields.io/badge/DSH-0.3.0--rc.5_verified-blue.svg)](./docs/P0-%E5%AE%9E%E6%B5%8B%E7%BB%93%E8%AE%BA.md)

[English](README.md) | 中文

DeepSeek Harness（DSH）工作组空间插件。把散落的工作区按「工作组空间」目录统一收拢：在组空间目录下创建工作区（目录名称与显示名称同步），提供管理工作组空间的侧栏面板，并接管内置「添加工作区」流程。

当前版本 `0.2.2`：Host 服务、HTTP API、浏览器 UI 与单元测试已实现，支持 DSH `0.3.0-rc.4` / `0.3.0-rc.5`（Web profile）。设计与接口文档见 [`docs/`](./docs/README.md)。

### 功能

- **统一创建流程**：点击侧栏内置「添加工作区」按钮，打开本插件的创建流程；默认选择默认组空间，可切换组空间或新建工作组空间。
- **创建工作区**：输入目录名称时显示名称自动同步，手动修改显示名称后解除同步（可恢复同步）。
- **管理面板**：点击侧栏底部「工作组空间」图标按钮打开，支持搜索、显示已归档、归档/取消归档、改名、移动目录（跨磁盘移动二次确认）、设为默认、移除（删除会话或保留到未分组）、删除（移除文件与会话，二次确认）、批处理（归档/取消归档/移除/删除），并可展开查看组内工作区与创建工作区。
- **按工作组空间分组**：侧栏「视图选项 → 分组方式」新增「按工作组空间」与「按工作组空间树」。选择后工作组空间作为顶层可折叠分区，组内工作区平铺或按目录层级嵌套，未归属的工作区/会话进入「未分组」分区；分组偏好持久化。管理面板内同样按组空间展示其工作区与会话。
- **工作区选择框按工作组空间折叠**：对话输入框上方的工作区选择框按工作组空间分组展示，点击组标题可折叠/展开（默认展开、折叠状态持久化），组内工作区带层级缩进，未归属工作区进入「未分组」；搜索时平铺匹配结果。
- **从已有 workspace.json 导入**：首次启动且尚无组空间时弹出引导弹窗，预览按工作区父目录聚类生成的组空间并一键导入初始化（可跳过，也可在管理面板随时手动导入）；只读 workspace.json，不修改原文件与工作区登记。
- **双语界面**：插件全部界面文案（弹窗、管理面板、提示、校验与错误信息）跟随 DSH 的语言设置（Settings → General），默认英文，中文说明见 README.zh.md。
- **不修改 DSH 本体**：通过 `dsh.bundle` + `dsh.client` 与槽位注入集成。

### 安装

**npm 官方源（发布后）**

```sh
dsh plugin --profile <profile-name> add dsh-workspace-group
dsh --profile <profile-name>
```

**本地源码**

```sh
git clone https://github.com/danniod/dsh-workspace-group.git
cd dsh-workspace-group
npm install
npm run build
dsh plugin --profile demo add /absolute/path/to/dsh-workspace-group
dsh --profile demo
```

可用 `dsh --profile demo --dump-config | grep -A2 dsh-workspace-group` 确认插件层已加载。

### 使用

1. **新建工作组空间**：点击侧栏底部「工作组空间」打开管理面板 →「新建工作组空间」→ 浏览目录（默认打开 `defaultPickerDirectory`，不再固定 `~/Downloads`）→ 输入显示名 → 创建。首个组空间自动成为默认组空间。
   - 首次启动若检测到 DSH 已有工作区，会先弹出「从已有工作区初始化」：确认导入（按父目录生成组空间）或跳过；跳过状态持久化，后续可在管理面板点「从 workspace.json 导入」。
2. **创建工作区**：
   - 内置「添加工作区」按钮 → 统一创建流程（默认组空间，可切换或新建组空间）；
   - 或在管理面板展开某组空间 →「创建工作区」，直接落在该组空间目录下。
3. **管理组空间**：管理面板内进行搜索、归档/取消归档、改名、移动目录、移除、删除与批处理。

### 配置

在 `cordis.yml` 中调整：

```yaml
- insert:
    - id: dsh-workspace-group
      name: dsh-workspace-group
      config:
        defaultPickerDirectory: '/Users/<you>/Projects'
        rememberLastPickerDirectory: true
        batchOperationLimit: 100
```

完整配置项与 HTTP 接口见 [`docs/04-接口契约.md`](./docs/04-接口契约.md) 与 [`docs/P0-实测结论.md`](./docs/P0-实测结论.md)。

### 开发

```sh
npm install
npm run typecheck   # Host + Client 类型检查
npm test            # vitest（Host 单元测试）
npm run build       # lib/index.js + lib/client.js
```

目录：`src/*.ts`（Host）、`src/client/**`（浏览器 bundle）、`tests/host/**`、`scripts/build-client.mjs`、`docs/`。

### 已知限制

- DSH 0.3.0-rc.4 无物理删除会话 API；「删除会话」实现为解除工作区归属并归档会话（可从归档视图恢复），不会删除会话日志文件。
- 组空间目录移动后，旧路径下的会话因 `SessionHeader.cwd` 不可变会落入「未分组」；移动目标路径的父目录必须已存在。
- 跨盘移动复制会校验文件内容并保留普通文件权限位；目标父目录不存在时统一返回 400。
- 侧栏分组模式通过运行时替换内置 `sidebar.workspaces` 组件（vendored fork of `@deepseek-ai/dsh-client-ui-workspace`）实现，DSH 升级后若内置实现变动需同步更新 vendored 源码。
- 插件被禁用/卸载后，若侧栏分组偏好仍是扩展值（按工作组空间/按工作组空间树），内置列表会回退为普通工作区分组，视图选项菜单中无选中项，重新选择一次即可；禁用时 fork 组件会恢复为内置组件。
- 归档的工作组空间在侧栏两种分组模式下仍作为分区显示（归档只影响管理面板默认列表，不解除工作区归属）。
- 内置「添加工作区」按钮的图标与 aria-label 仍来自 DSH（流程由本插件接管）。
