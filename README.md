# dsh-workspace-group

中文 | [English](#english)

## 中文

DeepSeek Harness（DSH）工作组空间插件。把散落的工作区按「工作组空间」目录统一收拢：在组空间目录下创建工作区（目录名称与显示名称同步），提供管理工作组空间的侧栏面板，并接管内置「添加工作区」流程。

当前版本 `0.2.0`：Host 服务、HTTP API、浏览器 UI 与单元测试已实现，支持 DSH `0.3.0-rc.4`（Web profile）。设计与接口文档见 [`docs/`](./docs/README.md)。

### 功能

- **统一创建流程**：点击侧栏内置「添加工作区」按钮，打开本插件的创建流程；默认选择默认组空间，可切换组空间或新建工作组空间。
- **创建工作区**：输入目录名称时显示名称自动同步，手动修改显示名称后解除同步（可恢复同步）。
- **管理面板**：点击侧栏底部「工作组空间」图标按钮打开，支持搜索、显示已归档、归档/取消归档、改名、移动目录（跨磁盘移动二次确认）、设为默认、移除（删除会话或保留到未分组）、删除（移除文件与会话，二次确认）、批处理（归档/取消归档/移除/删除），并可展开查看组内工作区与创建工作区。
- **按工作组空间分组**：侧栏「视图选项 → 分组方式」新增「按工作组空间」与「按工作组空间树」。选择后工作组空间作为顶层可折叠分区，组内工作区平铺或按目录层级嵌套，未归属的工作区/会话进入「未分组」分区；分组偏好持久化。管理面板内同样按组空间展示其工作区与会话。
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

---

## English

[中文](#中文) | English

A workgroup space plugin for DeepSeek Harness (DSH). It groups scattered workspaces under user-chosen workgroup space directories: create workspaces inside a group directory with directory name and display name kept in sync, manage groups in a sidebar panel, and take over the built-in Add workspace flow.

Version `0.2.0`: Host service, HTTP API, browser UI and unit tests implemented for DSH `0.3.0-rc.4` (Web profile). Design and API docs live in [`docs/`](./docs/README.md).

### Features

- **Unified creation flow**: the built-in Add workspace button opens this plugin's flow; the default group space is preselected, and you can switch groups or create a new one.
- **Create workspace**: the display name follows the directory name while typing; editing the display name detaches the sync (and can be restored).
- **Management panel**: click the **Workgroup Spaces** button at the sidebar footer to search, show archived, archive/unarchive, rename, move directory (cross-disk second confirmation), set default, remove (delete sessions or keep ungrouped), delete (removes files and sessions, second confirmation) and batch operations; expand a group to see its workspaces and create a new one.
- **Group by workgroup space**: the sidebar View Options → Group by menu gains **By workgroup space** and **Workgroup space tree**. Workgroup spaces render as top-level collapsible sections; workspaces inside are flat or nested by directory hierarchy, and workspaces/sessions outside any group land in an **Ungrouped** section. The choice is persisted. The management panel also groups workspaces and sessions by workgroup space.
- **No DSH core changes**: integrates via `dsh.bundle` + `dsh.client` and slot contributions.

### Install

```sh
dsh plugin --profile <profile-name> add dsh-workspace-group
dsh --profile <profile-name>
```

Or from a local checkout:

```sh
git clone https://github.com/danniod/dsh-workspace-group.git
cd dsh-workspace-group
npm install && npm run build
dsh plugin --profile demo add /absolute/path/to/dsh-workspace-group
dsh --profile demo
```

### Usage

1. **New Workgroup Space**: sidebar footer **Workgroup Spaces** → **New Workgroup Space** → browse to a directory (defaults to `defaultPickerDirectory`, not `~/Downloads`) → confirm display name. The first group becomes the default.
2. **Create workspace**: the built-in Add workspace button opens the unified flow (default group, switchable, or create a new group); or expand a group in the panel and click **Create workspace** to create directly in that group directory.
3. **Manage groups**: search, archive/unarchive, rename, move, remove, delete and batch operations in the panel.

### Configuration

```yaml
- insert:
    - id: dsh-workspace-group
      name: dsh-workspace-group
      config:
        defaultPickerDirectory: '/Users/<you>/Projects'
        rememberLastPickerDirectory: true
        batchOperationLimit: 100
```

See [`docs/04-接口契约.md`](./docs/04-接口契约.md) and [`docs/P0-实测结论.md`](./docs/P0-实测结论.md) for the full contract.

### Development

```sh
npm install
npm run typecheck
npm test
npm run build
```

### Known limitations

- DSH 0.3.0-rc.4 has no public session-deletion API; "delete sessions" detaches them from the workspace and archives them (restorable from archived view) without deleting session logs.
- After moving a group directory, sessions under the old path fall into Ungrouped because `SessionHeader.cwd` is immutable; the parent directory of the target path must already exist.
- Cross-disk moves verify copied content and preserve regular-file mode bits; a missing target parent returns 400 consistently.
- The sidebar grouping modes replace the registered `sidebar.workspaces` component at runtime (vendored fork of `@deepseek-ai/dsh-client-ui-workspace`); DSH upgrades may require syncing the vendored sources.
- After the plugin is disabled/uninstalled, a persisted group-by preference of a plugin mode falls back to the built-in workspace grouping with no menu item selected; pick a mode once to reset it. Disabling the plugin restores the built-in component.
- Archived group spaces still appear as sidebar sections in the group-space modes: archiving only hides a group from the default management-panel list and never detaches its workspaces.
- The built-in Add workspace button label/icon still comes from DSH (its flow is owned by this plugin).