---
description: "面向在同一存储根目录上既创建会话又挂载 Workspace 注册表的组合的 Workspace 记账请求存储（ctx.workspaceAccounting）：创建方记录、注册表下次启动时兑现的持久请求。"
kind: "package-reference"
---

# @deepseek-ai/dsh-workspace-accounting

[English](README.md) | 中文

## 概述

当会话是在不挂载 Workspace 注册表的进程里创建时（例如 ACP profile），而之后由 Web 或 Desktop 进程列出它们，使用此包。创建方为每个会话记录一条记账请求；挂载注册表的 profile 下次启动时读取已存的请求，把每个会话加入其目录对应的 Workspace，并删除该请求。JSON 存储后端没有跨进程写锁，因此创建方绝不直接写 Workspace 账本。本包需要领域数据形态，不增加任何模型可见内容。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

在每一个共用存储根目录、且要么创建会话、要么挂载 Workspace 注册表的 profile 中挂载本插件：

```yaml
- name: '@deepseek-ai/dsh-storage'
- name: '@deepseek-ai/dsh-storage-json'
- name: '@deepseek-ai/dsh-storage-domain'
  config:
    backend: json
- name: '@deepseek-ai/dsh-workspace-accounting'
```

该配置项等待 `storageDomain` 就绪后提供 `ctx.workspaceAccounting`。创建方用 `ctx.get('workspaceAccounting')` 读取该服务，因此没有本包的组合照常创建会话，只是不留请求；必须记录或兑现的配置项把该服务列入 `inject`。

### 记录请求

会话落盘后，调用 `record(request)`，传入会话 id、会话 header 中记录的工作目录以及会话的创建时间。请求作为独立文档存入存储根目录下的 `workspace_accounting/requests/<sessionId>.json` 后，调用才结束；写入失败时以该失败拒绝。再次记录同一会话会替换它先前的请求。

### 读取与删除请求

`requests()` 按存储顺序返回所有已存的请求，`remove(sessionId)` 删除其中一条；删除没有请求的会话不改变存储。每次调用都会打开请求领域，并在结束前关闭它，因此没有调用会把领域占着挡住下一次调用。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

### 设计理念

本存储是 `workspace_accounting` 领域唯一的读写方。Workspace 注册表在启动时消费它：经 `attachSession` 兑现每条请求并删除，注册表自己从不打开该领域。不同进程的创建方可以同时追加而不写同一个单元，因为布局为每条请求保留一份文档。

### 源码地图

| 文件 | 职责 |
|---|---|
| [`src/index.ts`](src/index.ts) | 插件入口：建立在 `storageDomain` 之上、带 `record`、`requests` 与 `remove` 的 `ctx.workspaceAccounting` |
| [`src/spec.ts`](src/spec.ts) | 领域声明：请求 schema 与 `defineDomain` 规范 |

### 持久形态

本存储打开 `workspace_accounting` 领域（版本 1），每条记录一份文档：一张以 Session id 为键的 `requests` 表，记录包含 `sessionId`、规范的 `cwd` 与 `createdAt`。不符合 schema 的记录在领域打开时被挪开，打开照常继续。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

当包级约定不够用时阅读以下页面。

- [Workspace 子系统](../../../docs/subsystems/workspace.zh.md#accounting-requests)——服务签名，以及注册表如何兑现请求。
- [dsh-workspace](../workspace/README.zh.md#grouping-sessions-under-a-project)——读取并删除已存请求的注册表。
- [ACP Workspace 记账请求](../../../.agents/notes/implemented/architecture/2026-12-15-acp-workspace-accounting-requests.zh.md)——为什么创建方记录请求而不直接写 Workspace 账本。

-----

<a id="model-experience"></a>
## 模型体验

### Workspace 记账请求

#### 模型看到什么

没有。`ctx.workspaceAccounting` 只向宿主侧消费方提供请求存储：此包不注册工具、不注入提示词、不写入会话事件，因此没有请求字段会携带此包数据。

#### Token 影响

每个请求的直接 token 为零。

#### KV Cache 影响

与实时请求无关：此包绝不触及请求前缀，因此不会使提供方缓存复用失效。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>


这些限制说明请求存储何时不合适，或何时需要特别的运维注意。它们是当前包约束，不是任务积压。

- **不与正在记录的创建方排序**——注册表在另一进程仍在记录时启动，只兑现它读取之前已存下的请求；之后记录的请求要等下次启动。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>
