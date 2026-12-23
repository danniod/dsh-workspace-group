# dsh-workspace-group

中文 | [English](#english)

## 中文

DeepSeek Harness（DSH）工作组空间插件仓库。插件将散落的工作区按「工作组空间」目录统一收拢，提供统一的「新建工作组空间」入口、按组空间创建工作区、组空间管理面板，以及列表「按工作组空间」分组方式。

当前仓库先交付设计与使用文档，详见 [`docs/`](./docs/README.md)；插件包完成构建发布后按下方命令安装使用。

### 安装

**npm 官方源（发布后）**

```sh
dsh plugin --profile <profile-name> add dsh-workspace-group
dsh --profile <profile-name>
```

`<profile-name>` 替换为你的 profile 名称；不指定 profile 时使用默认 profile。

**本地源码**

```sh
git clone <repo-url>
cd dsh-workspace-group
npm install && npm run build
dsh plugin --profile demo add ./dsh-workspace-group
dsh --profile demo
```

可用 `dsh --profile demo --dump-config` 确认 `dsh-workspace-group` 层已加载。

### 使用

1. **新建工作组空间**：点击侧栏「新建工作组空间」，选择目录并确认显示名；首个组空间自动成为默认组空间。
2. **创建工作区**：在工作区总栏点击创建，使用默认组空间；在工作组列表中点击创建，使用该组空间的目录地址。输入目录名称时显示名称同步生成，可手动修改。
3. **分组查看**：在会话/工作区列表的「分组方式」中选择 **按工作组空间**，工作区以工作组空间形式展示，展开可查看其下工作区与会话。
4. **管理组空间**：点击侧栏底部图标按钮打开管理面板，支持搜索、归档/取消归档、修改名称、移动目录（跨磁盘移动需二次确认）、移除（删除会话或保留到未分组）、删除（提示将移除文件和会话并二次确认）与批量操作。

### 配置

在 `cordis.yml` 中调整目录选择默认位置等参数：

```yaml
- insert:
    - id: workspace-group
      name: dsh-workspace-group
      config:
        defaultPickerDirectory: '/Users/<you>/Projects'
        rememberLastPickerDirectory: true
```

完整配置项见 [`docs/04-接口契约.md`](./docs/04-接口契约.md)。

---

## English

[中文](#中文) | English

A workgroup space plugin repository for DeepSeek Harness (DSH). It groups scattered workspaces under user-chosen workgroup space directories, with a unified **New Workgroup Space** entry, workspace creation inside a group, a management panel, and a **By Workgroup Space** grouping mode.

This repository currently ships design and usage documentation in [`docs/`](./docs/README.md); install the plugin once its package is built and published.

### Install

**From npm (after publication)**

```sh
dsh plugin --profile <profile-name> add dsh-workspace-group
dsh --profile <profile-name>
```

Replace `<profile-name>` with your profile name; omit the profile flag to use the default one.

**From a local checkout**

```sh
git clone <repo-url>
cd dsh-workspace-group
npm install && npm run build
dsh plugin --profile demo add ./dsh-workspace-group
dsh --profile demo
```

Run `dsh --profile demo --dump-config` to verify the `dsh-workspace-group` layer is loaded.

### Usage

1. **New Workgroup Space**: click **New Workgroup Space** in the sidebar, pick a directory and confirm the display name. The first group becomes the default group automatically.
2. **Create a workspace**: use the create button on the workspace bar for the default group, or the create button on a group row for that group's directory. The display name syncs with the directory name as you type and can be edited independently.
3. **Group view**: select **By Workgroup Space** under *Group by* in the session/workspace list. Workspaces are displayed as workgroup spaces; expand one to see its workspaces and sessions.
4. **Manage groups**: click the bottom icon button in the sidebar to open the management panel — search, archive/unarchive, rename, move directory (second confirmation for cross-disk moves), remove (delete sessions or keep them under Ungrouped), delete (warns that files and sessions will be removed, with second confirmation), and batch operations.

### Configuration

Set the default directory for the picker in `cordis.yml`:

```yaml
- insert:
    - id: workspace-group
      name: dsh-workspace-group
      config:
        defaultPickerDirectory: '/Users/<you>/Projects'
        rememberLastPickerDirectory: true
```

See [`docs/04-接口契约.md`](./docs/04-接口契约.md) for the full configuration reference.
