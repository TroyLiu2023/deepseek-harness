# Agent Note: ACP 会话经记账请求进入 Workspace

Status: implemented

[English](2026-12-15-acp-workspace-accounting-requests.md) | 中文

## 问题

一个 Session 属于哪个 Workspace 只记录一次，写在某条 Workspace 记录中有序的 `sessionIds` 里，此后绝不再从 Session 的 cwd 派生（[Workspace 子系统](../../../../docs/subsystems/workspace.zh.md)）。写这份账本的有两条路径：API 网关为它创建的每个 Session 调用 `attachSession`；注册表仅在首次启动时按目录对已存储的 Session 分组。首次启动之后，Session 只能通过 `attachSession` 加入 Workspace。

ACP profile（[仅面向自动化的协议](../simplification/2026-07-23-acp-automation-only-protocol.zh.md)）两条路径都没有。`session/new` 存下一个 Session，其 header 记录了 client 的 `cwd`，却没有任何环节为它记账。这个 Session 与 Web、Desktop 共用存储根目录，但不属于任何 Workspace，因此侧边栏把它列在 Ungrouped 下。ACP 协议线上也没有可供挂接的东西：`session/new` 只接受工作目录，不接受任何项目身份。

## 决策

`dsh-acp` 不写 Workspace 账本，其他未挂载注册表的进程同样不写。[`@deepseek-ai/dsh-workspace-accounting`](../../../../packages/workspace/workspace-accounting/README.zh.md) 以一个完整的能力接缝拥有这次交接：它的插件在 `storageDomain` 之上提供 `ctx.workspaceAccounting`，每次调用都打开独立的按记录分文件的 `workspace_accounting` 领域，并在结束前关闭。`record(request)` 为每个 Session 存一份文档，包含 Session id、Session header 中的规范 cwd 以及 Session 的创建时间；`requests()` 列出已存的文档；`remove(sessionId)` 删除其中一条。

两个包消费该服务。`session/new` 存下 Session 之后，`dsh-acp` 调用 `record`。`WorkspaceRegistry` 在每次启动时读取 `ctx.get('workspaceAccounting')`，把列出的请求从旧到新兑现并逐条删除；它从不打开该领域。随附的组合在两侧都挂载该插件，并用配置项级的 `inject` 固定先后：[`dsh-acp-app`](../../../../packages/bundle/acp-app/README.zh.md) 的 `acp` 配置项与 [`dsh-web-app`](../../../../packages/bundle/web-app/README.zh.md) 的 `workspace` 配置项都等待该服务。挂载了注册表但没有该存储的组合照常启动，不兑现任何请求；没有存储的地方也不会产生请求。

兑现时重新解析已存 header 的 cwd；目录仍然一致的请求，把 Session 加入该规范路径上的 Workspace（没有 Workspace 拥有该目录时新建），走的正是网关路径所用的 `attachSession` 校验。请求的 Session 不存在、header 没有 cwd，或目录缺失、解析到另一路径时，该请求被删除并记警告。其他任何失败都保留请求到下次启动，任何失败都不拒绝启动。

只有 `session/new` 记录请求。`session/resume` 与 `session/load` 返回的是已存在的 Session；`workspaceAccounting: false` 关闭记录。没有提供 `workspaceAccounting` 服务的组合创建的 Session 不留请求。记录失败时 `session/new` 以内部错误失败，错误的 `data` 带有 Session id，已存储的 Session 保留，与网关的 Workspace 挂接失败时一致。

两个消费方都只通过服务声明触及该存储，并把它作为可选 peer 仅为类型而导入；在存储的配置项挂载之前，`dsh-acp` 与 `dsh-workspace` 都不会加载它的任何代码。

## 考虑过的替代方案

**让 `dsh-acp` 直接调用 `attachSession`。** 不予采用。JSON 存储后端没有跨进程写锁（[storage-json 限制](../../../../packages/storage/storage-json/README.zh.md)）：ACP 进程写 `workspace` 单元时，正在写它的 Web 或 Desktop 可能交错替换文件，最后完成者胜出，账本因此可能丢失另一进程刚写入的 Workspace 或 Session。

**在 ACP profile 中组合 `WorkspaceRegistry`。** 不予采用。已挂载的注册表会执行一次性引导并写入已初始化标记。若这发生在首次启动 Web 或 Desktop 之前的 ACP 进程里，引导就被消耗在那里，Desktop 再也不会为用户已存储的历史分组。

**注册表运行期间兑现请求。** 不予采用。Host 没有监视存储根目录的机制，无法得知其他进程存入了 Session；为此单独加一个监视器，等于在串行化注册表写入的操作链之外增加第二个写入触发源。其他进程存入的 Session 要等运行中的侧边栏下一次请求列表才会出现，而在注册表重启之前，它被列在 Ungrouped 下。

**让 `session/resume` 与 `session/load` 也记录请求。** 不予采用。两者返回的都是已存在的 Session，其记账状态在创建时就已确定。在那里记录会为早于本决定的 Session 记账，这是首次启动引导的职责，而引导保持一次性。

**让无法读取的请求存储使注册表启动失败。** 不予采用。请求是账本的输入，不是账本的一部分。该失败被记录，启动照常继续，其中的请求留待下次启动。

**以从 `dsh-workspace` 导出函数的方式共享请求格式。** 不予采用。插件入口只导出 Loader 加载的内容，以及供其他包扩展的 Service Definition 类（[包面规则](../../../../docs/defensive-patterns/package-surface.zh.md)）；这个写入会变成任何包都能导入的 API，而无需经过限定其作用域的 Loader 配置项。

**在 `dsh-workspace` 和 `dsh-acp` 中各声明一次请求格式。** 不予采用。同一份持久格式的两份声明只能靠人工保持一致，查重门禁也会拒绝这段重复声明。由一个包拥有格式，两侧经它的服务访问。

**把存储做成 `dsh-workspace` 的第二个 Loader 入口。** 不予采用。同一条规则规定包的 `exports` 映射使用标准键集合，新增键属于需要领域负责人确认的例外。独立成包则不需要任何例外。

**让 `WorkspaceRegistry` 强制依赖该存储。** 不予采用。在进程内为会话记账的组合挂载注册表时并不挂载存储，强制依赖会让它们只为满足 inject 而多出一个依赖。注册表在该服务存在时读取它，随附的 Web 组合用配置项级的 `inject` 固定先后。

## 结果

ACP 创建的 Session 会加入其目录对应的 Workspace，Web 或 Desktop 下次启动时把它列在该项目下，而不是 Ungrouped。没有 Workspace 的目录会得到一个，自动化 client 当作 `cwd` 传入的临时目录也不例外；`workspaceAccounting` 为不想要这些项目的部署而设。账本只有一个写入方：对 `sessionIds` 的每次写入都来自已挂载的注册表。

Session 要等注册表启动后才被分组，因此已经在运行的 Web 或 Desktop 进程会把它列在 Ungrouped 下，直到重启。`session/new` 可能在 Session 已存储之后失败。挂载了存储的注册表每次启动在存储根目录下列出一次请求，不在[启动门禁](../testing/2026-12-01-workspace-startup-io.zh.md)统计的持久化根目录之内；遇到尚未索引的 Session 的请求时，启动会再多列出一次已存储的 header。

workspace 组多出第二个包；创建会话但不挂载注册表的 profile 多挂载一个配置项，这些会话就会得到记账。

共用同一存储根目录的两个 GUI 进程仍然在没有跨进程锁的情况下写 `workspace` 单元；本决定不处理这一点。
