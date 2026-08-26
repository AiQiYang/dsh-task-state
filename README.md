# dsh-task-state — 把 Agent 的「当前真相」从聊天记录里独立出来

> Current truth over transcript. Delta over repetition. State update over new paragraph.
> Stable identity over changing headings. Evidence over self-reporting. Artifact first, chat second.

一个面向 **DeepSeek Harness（DSH）** 的动态 Cordis 插件：Agent 通过一组 `task_*` 结构化工具维护可修订的任务状态（目标、计划、问题、风险、决定、验证证据、下一步），Web 界面里的可折叠面板实时渲染「当前真相」，而不是让用户在越来越长的聊天记录里自己拼状态。

**一句话：聊天记录只能告诉你过去说过什么；这个插件维护的是——任务现在变成了什么。**

## 目录

- [为什么做这个](#为什么做这个)
- [设计原则](#设计原则)
- [功能特性](#功能特性)
- [与类似工具的对比](#与类似工具的对比)
- [快速开始](#快速开始)
- [工具参考](#工具参考)
- [状态模型与运行时门禁](#状态模型与运行时门禁)
- [架构](#架构)
- [Roadmap](#roadmap)
- [License](#license)

## 为什么做这个

Agent 完成的是一个会不断修改、推翻、验证、回滚的任务；聊天却是一个只能不断追加消息的时间线。两者在数据结构上天然不匹配：

1. **工作状态是可变的，聊天记录是只增不改的。** 第一轮说"修改了 A、B、C"，第二轮说"改成了 D、E"——用户必须自己判断 A、B、C 的修改还在不在、第一版结论是否失效。修正本应是一次状态修改，聊天界面却把它表现成了又一篇文章。
2. **用户被迫在脑中维护「当前真相」。** 会话越长，认知成本越高：现在到底完成了吗？哪些结论已经失效？哪些测试是在最新代码上跑的？
3. **自然语言没有稳定标识。** "问题二"和"潜在竞态条件"是同一件事吗？没有稳定 ID，前端无法做状态更新、修订对比、历史追踪。
4. **长文本把事实、推测、决定混在一起。** "我修了三个文件……可能 Redis 有问题……应该完成了"——人类需要自己拆解。
5. **跨会话后问题更明显。** 真正应该持久化的不是聊天记录，而是任务的当前状态、历史版本、证据和未解决事项。

本插件是这套理念的最小可运行实现，核心机制全部由运行时控制，不依赖模型的自觉：

- **ID 由运行时分配**（I-01、TEST-002、P-03…），模型只能引用、不能发明；
- **完成由门禁裁决**：`task_complete` 在仍有未解决事项或最新验证失败时返回 `blocked` 并列出原因；
- **证据绑定校验**：把 issue 标记为 resolved 时，引用的 TEST-* 必须真实存在且为 passed；
- **失败验证自动 supersede**：同一条命令的旧失败记录保留为历史，门禁只看最新一次；
- **revision 快照 + 回滚**：每次状态变更都是一次「Git commit」，支持回滚到任意历史修订。

## 设计原则

1. **Current truth over transcript** — 当前真实状态比完整聊天记录更重要。
2. **Delta over repetition** — 后续轮次展示变化，不重复全部内容。
3. **State update over new paragraph** — 修正更新原对象，而不是再写一段解释。
4. **Stable identity over changing headings** — 问题、决定、风险、测试都有稳定 ID。
5. **Evidence over self-reporting** — "测试通过"来自测试工具，而不是 Agent 自称。
6. **Artifact first, chat second** — 任务状态与证据是主体，聊天只是控制入口。

## 功能特性

- **9 个 `task_*` 结构化工具**：创建任务、推进计划、创建/更新事项（问题/风险/决定）、记录验证、设置下一步、完成（带门禁）、回滚、读状态。
- **可折叠状态面板**：默认一行摘要（任务 ID · 修订号 · 状态徽章 · 未解决计数），点击展开完整状态；内部各分区渐进披露，证据与历史默认折叠。
- **运行时完成门禁**：未解决事项、最新验证失败、零验证记录 → 拒绝完成并给出原因。
- **证据链**：resolved 必须绑定真实存在的 passed 验证；旧失败验证自动标记 `supersededBy`。
- **revision 快照与回滚**：每次变更可回滚；回滚本身也是一条修订（追加式）。
- **跨会话持久化**：状态写入工作区 JSON 文件，插件重启后原样恢复（不再需要重读聊天历史）。
- **事实/推测/决定分离**：issue 分 `issue` / `risk` / `decision` 三类，界面用不同徽章区分。

## 与类似工具的对比

「Agent 任务状态管理」是 2025–2026 的热门方向，已有不少项目。本插件的定位是 **DSH 生态内、带运行时门禁与证据链的轻量任务状态内核**，与主流方案各有取舍：

| 工具 | 形态 | 与本文档的差异 |
|---|---|---|
| [pmlens](https://github.com/flc-design/pmlens) | MCP server（Claude Code / Codex CLI） | 跨 host 的项目管理：任务、进度、决策可视化；与本插件同为"任务状态优先"，但它是适配层，本插件是 DSH 原生并有完成门禁 |
| [mcp-micromanage-your-agent](https://github.com/yodakeisuke/mcp-micromanage-your-agent) | MCP server | 顺序任务计划/追踪/可视化，commit 级粒度；无运行时完成门禁 |
| [agent-tasks](https://github.com/keshrath/agent-tasks) | pipeline 驱动任务管理 | stages / dependencies / artifacts / 多 agent 协作；更重，面向管线编排 |
| [mneme](https://github.com/CVPaul/mneme) | 三层记忆架构 | persistent facts + cross-session task tracking + 执行记忆；侧重长期记忆，不强调门禁 |
| [Turritopsis](https://github.com/anhe2021212-spec/Turritopsis) | 项目知识/交接库 | 面向跨长项目的手把手交接，非任务状态机 |
| Claude Code [Agent SDK todo-tracking](https://code.claude.com/docs/en/agent-sdk/todo-tracking) | 官方 todo 工具 | 单一 todo 列表，无证据绑定/门禁/回滚 |
| dsh-global-task-list / dsh-pipeline-kernel（DSH 生态） | DSH 插件 | 已有任务/管线类插件，但未见完成门禁 + 证据链 + revision 回滚的组合 |

**本插件的差异化组合**：① 运行时完成门禁（完成由证据裁决，模型不能自报完成）；② 证据绑定与自动 supersede；③ Git 式 revision 快照与回滚；④ DSH 原生可折叠 UI 面板，与聊天同屏呈现"当前真相"。

## 快速开始

### 前置

- 一个可运行 DSH Web 的环境（本插件使用 `conversation.input.dock` 槽位与动态插件机制）。

### 安装（动态插件，无构建步骤）

1. 打开 `plugin/host.js`，把顶部的 `PERSIST_FILE` / `PERSIST_WORKSPACE` 改成**你的会话工作区绝对路径**（DSH 动态插件的 Host 侧拿不到 session cwd，这是原型限制，见 [架构](#架构)）。
2. 在 DSH 会话里调用 `cordis_define`，把 `plugin/host.js` 的内容粘贴到 `code.host`，把 `plugin/client.js` 的内容粘贴到 `code.client`，`idPrefix` 用 `task`。
3. `cordis_run` 激活（Client 面板首次运行需在界面批准）。
4. 输入区上方出现一行「任务状态」摘要面板 —— 完成。

### 使用

让 Agent 按如下顺序调用工具（也可以在对话里直接说"建一个任务：…"让模型代劳）：

```
task_start {goal, plan: [{title}, …], nextActions: […]}
task_plan_update {planId: "P-01", status: "done"}
task_validation_record {type: "unit_test", status: "passed", passed: 4, failed: 0, command: "node --test …"}
task_issue_create {title: "…", kind: "issue"|"risk"|"decision", severity}
task_issue_update {issueId: "I-01", status: "resolved", evidenceRefs: ["TEST-001"]}
task_complete          # 门禁不满足时返回 blocked 及原因
task_rollback {toRevision: 3}   # 回滚到历史修订
task_status            # 读取当前真相
```

## 工具参考

| 工具 | 说明 |
|---|---|
| `task_start` | 创建任务（goal 必填；可选 plan / nextActions）。ID 由运行时分配 |
| `task_plan_update` | 计划项状态：`todo` / `in_progress` / `done` |
| `task_issue_create` | 创建事项，返回稳定 ID（I-01…）。`kind`: issue / risk / decision |
| `task_issue_update` | 事项状态：`open` / `in_progress` / `resolved` / `superseded` / `invalidated`；转换由运行时校验；resolved 可绑定 `evidenceRefs`（TEST-* 必须存在且 passed） |
| `task_validation_record` | 记录验证（来自真实退出码，不要编造）。同 (type, command) 的旧记录自动 supersede |
| `task_set_next_actions` | 整体替换下一步列表 |
| `task_complete` | 请求完成。门禁：无未解决事项、最新验证无失败、至少一条验证记录 |
| `task_rollback` | 回滚到历史修订（快照式，回滚本身追加一条修订） |
| `task_status` | 读取当前真相（含最近 Delta 与历史） |

## 状态模型与运行时门禁

```text
任务 TASK-1 @ R13（completed）
├── goal         目标
├── plan         P-01…P-04，todo / in_progress / done
├── issues       I-01…，issue / risk / decision，五态 + 证据绑定
├── validations  TEST-001…，同命令旧记录 supersededBy 新记录
├── nextActions  下一步
└── history      R1…R13，每条 = {revision, at, op, summary}（Delta 层）
```

门禁规则（`task_complete` 时强制执行）：

```text
有 open/in_progress 事项        → blocked（列出 ID）
最新验证（按 type+command 去重）有 failed → blocked（列出 ID）
没有任何验证记录                → blocked
全部通过                        → completed
```

## 架构

```text
DSH Web 界面
   │  2s 轮询 host.call('get-state')
   ▼
conversation.input.dock 面板（可折叠，渐进披露）      ← Client 半部
   ▲
   │ harness.handle('get-state')
Host 半部（内存状态 + 持久化）
   ├── task_* 结构化工具（harness.defineTool / registerTool）
   ├── 运行时门禁与证据校验
   ├── revision 快照 / history / 回滚
   └── 每次 commit 串行写盘 → 工作区 task-state.json，启动时恢复
```

**持久化说明**：状态按 revision 追加式写入工作区的 `task-state.json`（含全部快照与历史），插件重启/更新后自动恢复 —— 这是"跨会话围绕任务恢复，而不是围绕聊天恢复"的最小闭环。

**已知限制（原型）**：① 动态插件的 Host 半部拿不到 session cwd，持久化路径需要手动配置；生产版应改为由宿主注入（如 `session.header.cwd` 或 sessionPersistence）；② 验证结果目前由模型在 `task_validation_record` 中报告（工具描述强制要求来自真实退出码），更彻底的做法是挂钩 bash/测试工具层自动生成 TEST-*；③ 面板为 2s 轮询，无 Host→Client 推送通道。

## Roadmap

- [ ] 持久化路径改为宿主自动注入（去配置化）
- [ ] 挂钩 bash 工具事件，测试退出码自动生成验证记录（消除"模型代报"）
- [ ] 多任务支持与任务切换（TASK-2 并发）
- [ ] 面板内交互：点击历史修订回滚、问题一键 reopen
- [ ] 输出协议独立成文档（事件流：task.started / plan.updated / test.completed / …），便于对接其他 Agent 运行时

## License

[MIT](./LICENSE)
