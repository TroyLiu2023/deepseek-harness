---
kind: upgrade-guide
description: "ACP `session/new` 会记录一条 Workspace 记账请求，Web 或 Desktop 下次启动时据此把会话归入项目；随附的 `acp` profile 多挂载一个插件配置项，ACP 会话不再停留在 Ungrouped。"
---

# ACP 会话在 Web 或 Desktop 下次启动时归入 Workspace

[English](guide.md) | 中文

## 变更

在 0.3.0-rc.1 中，经 `acp` profile 创建的 Session 虽然带着 `cwd` 存储，却不记账到任何 Workspace，因此 Web 与 Desktop 把它列在 Ungrouped 下。

下一版本让 `session/new` 在 `$DSH_HOME/storages/workspace_accounting/requests/<sessionId>.json` 记录一条 Workspace 记账请求。Web 或 Desktop 每次在同一个 Harness home 上启动，都会删除这些请求，并把对应的 Session 挂接到其目录所属的 Workspace，没有 Workspace 拥有该目录时新建一个。ACP 会话因此从 Ungrouped 移到所属项目；ACP client 当作 `cwd` 使用过的目录会作为项目出现在侧边栏，临时目录也不例外。

随附的 `acp` profile 多挂载一个插件配置项 `@deepseek-ai/dsh-workspace-accounting`，其 `acp` 配置项等待该配置项提供的 `workspaceAccounting` 服务。随附的 `web` profile（Desktop 也叠放它）挂载同一个配置项，使其 Workspace 注册表兑现这些请求。请求无法写入时，`session/new` 现在以内部错误失败；`data.sessionId` 指明已存储的 Session。

从不运行 `acp` profile，或者只在没有任何 Web、Desktop profile 打开的 Harness home 上运行它的部署，除了多出请求文件之外不受影响。

## 迁移

1. 要让 ACP 会话不进入项目列表，设置 `workspaceAccounting: false`。patch 会替换目标条目的整个 `config`，因此要在 `$DSH_HOME/profiles/acp/cordis.patch.yml` 或 `--patch` overlay 中重复随附的取值：

   ```yaml
   - id: acp
     config:
       provider: deepseek-official
       model: deepseek-v4-flash
       workspaceAccounting: false
   ```

2. 不通过 `dsh-acp-app` 组合包、手动挂载 `@deepseek-ai/dsh-acp` 的 profile，在它的 patch 中插入同一个配置项来记录请求；没有它，会话会停留在 Ungrouped：

   ```yaml
   - insert:
       - id: workspace-accounting
         name: '@deepseek-ai/dsh-workspace-accounting'
   ```

3. ACP client 把 `session/new` 的内部错误当作创建失败并重试。`data.sessionId` 指明的 Session 仍保存在存储中。
4. 为避免探测 Session 进入共享历史而重定向 `session-persistence-jsonl` 根目录的 ACP client，要同时重定向 `storage-json` 的根目录。否则每次探测都会在共享存储根目录下留下一条请求，下次 Web 或 Desktop 启动时会将其删除并记警告。改为禁用 `workspace-accounting` 配置项，则 `acp` 配置项会在启动时失败。
5. 经 ACP 创建一个 Session，再在同一个 Harness home 上启动 Web 或 Desktop，确认该 Session 列在所属项目下，并且 `$DSH_HOME/storages/workspace_accounting/requests/` 下没有它的文件。设置 `workspaceAccounting: false` 后，确认 `session/new` 不在该目录写入任何文件。
