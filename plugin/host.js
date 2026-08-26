// ============================================================================
// dsh-task-state · Host 半部
//
// 用法：把本文件内容【原样】粘贴到 cordis_define 的 code.host 字段
//      （plugin.kind: 'new', idPrefix: 'task'）。
// 说明：本文件是纯 JavaScript 函数体，返回一个 Cordis Plugin 对象；
//      不使用 import / require / JSX / TypeScript。
//
// ⚠️ 必改：把下方两个常量改成【你的会话工作区绝对路径】。
//   原因：DSH 动态插件的 Host 半部拿不到 session cwd，只能显式指定持久化
//   路径与围栏 policy；写错路径会导致状态无法落盘（静默失败）。
//   这是原型限制，生产版应由宿主自动注入（见 README「架构」）。
// ============================================================================

return {
  async apply(ctx) {
    // ⚠️ 必改：你的会话工作区绝对路径
    const persistFile = '/你的工作区绝对路径/task-state.json'
    const persistPolicy = { mode: 'workspace-write', workspaceRoot: '/你的工作区绝对路径' }
    const fsService = ctx.get('fs')
    let lastPersistError = null

    const state = {
      taskId: null,
      goal: '',
      status: 'idle', // idle | in_progress | validating | blocked | completed
      plan: [],
      issues: [],
      validations: [],
      nextActions: [],
    }
    let history = []
    let snapshots = {}
    let revision = 0
    const counters = { plan: 0, issue: 0, validation: 0 }

    const clone = (v) => JSON.parse(JSON.stringify(v))
    const now = () => new Date().toISOString()

    // ---- 持久化：每次 commit 后串行写盘；启动时恢复 ----
    let persistChain = Promise.resolve()
    function persist() {
      if (!fsService) return
      persistChain = persistChain.then(async () => {
        try {
          const target = await fsService.resolve(persistFile)
          await fsService.writeText(target, JSON.stringify({ state, history, snapshots, revision, counters }), undefined, undefined, persistPolicy)
          lastPersistError = null
        } catch (err) {
          lastPersistError = String(err && err.message ? err.message : err)
          console.error('[task-state] 持久化失败:', lastPersistError)
        }
      })
    }
    async function load() {
      if (!fsService) return
      try {
        const target = await fsService.resolve(persistFile)
        const raw = await fsService.readText(target)
        const data = JSON.parse(raw)
        if (data && data.state && data.state.taskId) {
          Object.assign(state, data.state)
          history = Array.isArray(data.history) ? data.history : []
          snapshots = data.snapshots && typeof data.snapshots === 'object' ? data.snapshots : {}
          revision = typeof data.revision === 'number' ? data.revision : 0
          if (data.counters) {
            counters.plan = data.counters.plan || 0
            counters.issue = data.counters.issue || 0
            counters.validation = data.counters.validation || 0
          }
          console.log('[task-state] 已从 ' + persistFile + ' 恢复任务 @ R' + revision)
        }
      } catch (err) {
        // 尚无历史文件：从空状态开始
      }
    }
    await load()

    function commit(op, summary) {
      revision += 1
      snapshots[revision] = clone(state)
      history.push({ revision, at: now(), op, summary })
      persist()
    }
    function needTask() {
      if (!state.taskId) return { ok: false, error: '还没有任务，请先调用 task_start 创建任务' }
      return null
    }

    const ISSUE_KINDS = ['issue', 'risk', 'decision']
    const ISSUE_STATUS = ['open', 'in_progress', 'resolved', 'superseded', 'invalidated']
    const PLAN_STATUS = ['todo', 'in_progress', 'done']
    const VALIDATION_TYPES = ['unit_test', 'integration_test', 'compile', 'lint', 'other']
    const VALIDATION_STATUS = ['running', 'passed', 'failed']
    const TRANSITIONS = {
      open: ['in_progress', 'resolved', 'superseded', 'invalidated'],
      in_progress: ['open', 'resolved', 'superseded', 'invalidated'],
      resolved: ['open'],
      superseded: ['open'],
      invalidated: ['open'],
    }

    // 同 (type, command) 只取最新一条参与门禁；旧记录保留为历史并标记 supersededBy
    function latestValidations() {
      const latest = new Map()
      for (const v of state.validations) {
        const key = v.type + '|' + v.command
        const prev = latest.get(key)
        if (!prev || v.id > prev.id) latest.set(key, v)
      }
      return latest
    }

    function view() {
      return {
        taskId: state.taskId,
        goal: state.goal,
        status: state.status,
        revision,
        plan: state.plan,
        issues: state.issues,
        validations: state.validations,
        nextActions: state.nextActions,
        lastDelta: history.length ? history[history.length - 1] : null,
        history: history.slice(-40).reverse(),
        persistFile,
        lastPersistError,
      }
    }

    const tools = [
      {
        name: 'task_start',
        description: '创建一个结构化任务（当前真相的根）。goal 必填；可带 plan（计划项标题列表）与 nextActions（下一步动作）。之后所有状态更新都通过 task_* 工具进行，UI 面板会实时反映，而不是追加聊天消息。',
        properties: {
          goal: { type: 'string', description: '任务目标' },
          plan: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' } } }, description: '可选：计划项标题列表' },
          nextActions: { type: 'array', items: { type: 'string' }, description: '可选：下一步动作列表' },
        },
        required: ['goal'],
        async execute(args) {
          const goal = String(args.goal || '').trim()
          if (!goal) return { ok: false, error: 'goal 不能为空' }
          if (state.taskId) return { ok: false, error: '已有任务 ' + state.taskId + '，需先 task_complete 或 task_rollback' }
          state.taskId = 'TASK-1'
          state.goal = goal
          state.status = 'in_progress'
          state.plan = []
          state.issues = []
          state.validations = []
          state.nextActions = Array.isArray(args.nextActions) ? args.nextActions.map(String) : []
          counters.plan = 0
          counters.issue = 0
          counters.validation = 0
          if (Array.isArray(args.plan)) {
            for (const p of args.plan) {
              counters.plan += 1
              const title = p && typeof p === 'object' && p.title !== undefined ? p.title : p
              state.plan.push({ id: 'P-' + String(counters.plan).padStart(2, '0'), title: String(title), status: 'todo' })
            }
          }
          commit('task_start', '创建任务 ' + state.taskId + '：' + goal)
          return { ok: true, taskId: state.taskId, revision, status: state.status, plan: state.plan, nextActions: state.nextActions }
        },
      },
      {
        name: 'task_plan_update',
        description: '更新一个计划项的状态。planId 为 task_start 返回的计划项 ID（如 P-01），status 只能是 todo / in_progress / done。',
        properties: {
          planId: { type: 'string', description: '计划项 ID，如 P-01' },
          status: { type: 'string', enum: ['todo', 'in_progress', 'done'], description: '目标状态' },
        },
        required: ['planId', 'status'],
        async execute(args) {
          const blocked = needTask(); if (blocked) return blocked
          const id = String(args.planId || '')
          const target = state.plan.find((p) => p.id === id)
          if (!target) return { ok: false, error: '计划项 ' + id + ' 不存在' }
          const status = String(args.status || '')
          if (!PLAN_STATUS.includes(status)) return { ok: false, error: 'status 必须是 ' + PLAN_STATUS.join('/') }
          if (target.status === status) return { ok: false, error: id + ' 已经是 ' + status }
          target.status = status
          commit('task_plan_update', id + ' → ' + status)
          return { ok: true, revision, planItem: { id, status } }
        },
      },
      {
        name: 'task_issue_create',
        description: '创建一个有稳定 ID 的事项（问题 / 风险 / 决定），ID 由运行时分配（I-01、I-02…），后续通过 task_issue_update 按 ID 更新。不要自己发明编号。',
        properties: {
          title: { type: 'string', description: '事项标题' },
          kind: { type: 'string', enum: ['issue', 'risk', 'decision'], description: '类型：问题 / 风险 / 决定，默认 issue' },
          severity: { type: 'string', enum: ['low', 'medium', 'high'], description: '严重程度，默认 medium' },
          note: { type: 'string', description: '可选说明' },
        },
        required: ['title'],
        async execute(args) {
          const blocked = needTask(); if (blocked) return blocked
          const title = String(args.title || '').trim()
          if (!title) return { ok: false, error: 'title 不能为空' }
          const kind = ISSUE_KINDS.includes(args.kind) ? args.kind : 'issue'
          const severity = ['low', 'medium', 'high'].includes(args.severity) ? args.severity : 'medium'
          counters.issue += 1
          const issue = {
            id: 'I-' + String(counters.issue).padStart(2, '0'),
            title, kind, severity,
            status: 'open',
            evidenceRefs: [],
            note: args.note ? String(args.note) : '',
          }
          state.issues.push(issue)
          commit('task_issue_create', '新建' + (kind === 'issue' ? '问题' : kind === 'risk' ? '风险' : '决定') + ' ' + issue.id + '：' + title)
          return { ok: true, revision, issue }
        },
      },
      {
        name: 'task_issue_update',
        description: '按稳定 ID 更新一个事项的状态。status 只能是 open / in_progress / resolved / superseded / invalidated。状态转换由运行时校验（如 resolved 不可直接回到 in_progress）。标记 resolved/superseded 时可用 evidenceRefs 绑定证据（TEST-* 必须存在且 passed）。',
        properties: {
          issueId: { type: 'string', description: '事项 ID，如 I-01' },
          status: { type: 'string', enum: ['open', 'in_progress', 'resolved', 'superseded', 'invalidated'], description: '目标状态' },
          evidenceRefs: { type: 'array', items: { type: 'string' }, description: '可选：证据引用（TEST-* 必须存在且 passed）' },
          note: { type: 'string', description: '可选：说明（如结论修订理由）' },
        },
        required: ['issueId', 'status'],
        async execute(args) {
          const blocked = needTask(); if (blocked) return blocked
          const id = String(args.issueId || '')
          const target = state.issues.find((i) => i.id === id)
          if (!target) return { ok: false, error: id + ' 不存在' }
          const status = String(args.status || '')
          if (!ISSUE_STATUS.includes(status)) return { ok: false, error: 'status 必须是 ' + ISSUE_STATUS.join('/') }
          const allowed = TRANSITIONS[target.status] || []
          if (!allowed.includes(status)) {
            return { ok: false, error: '非法状态转换: ' + target.status + ' → ' + status + '（允许: ' + (allowed.length ? allowed.join('/') : '无') + '）' }
          }
          const refs = Array.isArray(args.evidenceRefs) ? args.evidenceRefs.map(String) : []
          if (refs.length) {
            for (const ref of refs) {
              if (ref.startsWith('TEST-')) {
                const v = state.validations.find((x) => x.id === ref)
                if (!v) return { ok: false, error: '证据 ' + ref + ' 不存在' }
                if (v.status !== 'passed') return { ok: false, error: '证据 ' + ref + ' 状态为 ' + v.status + '，不能作为已通过证据' }
              }
            }
            target.evidenceRefs = refs
          }
          if (args.note !== undefined) target.note = String(args.note)
          target.status = status
          commit('task_issue_update', id + ' → ' + status + (refs.length ? '（证据: ' + refs.join(',') + '）' : ''))
          return { ok: true, revision, issue: target }
        },
      },
      {
        name: 'task_validation_record',
        description: '记录一次验证结果（来自真实命令退出码/测试输出，不要自己编造）。type 为 unit_test / integration_test / compile / lint / other。同 (type, command) 的旧记录会被标记为已被本次运行替代，门禁只看最新一次。',
        properties: {
          type: { type: 'string', enum: ['unit_test', 'integration_test', 'compile', 'lint', 'other'], description: '验证类型' },
          status: { type: 'string', enum: ['running', 'passed', 'failed'], description: '结果' },
          passed: { type: 'number', description: '可选：通过数' },
          failed: { type: 'number', description: '可选：失败数' },
          command: { type: 'string', description: '可选：实际执行的命令' },
          note: { type: 'string', description: '可选说明' },
        },
        required: ['type', 'status'],
        async execute(args) {
          const blocked = needTask(); if (blocked) return blocked
          const type = VALIDATION_TYPES.includes(args.type) ? args.type : 'other'
          const status = VALIDATION_STATUS.includes(args.status) ? args.status : 'running'
          const command = args.command ? String(args.command) : ''
          counters.validation += 1
          const id = 'TEST-' + String(counters.validation).padStart(3, '0')
          const validation = {
            id, type, status,
            passed: typeof args.passed === 'number' ? args.passed : null,
            failed: typeof args.failed === 'number' ? args.failed : null,
            command,
            note: args.note ? String(args.note) : '',
            supersededBy: null,
          }
          if (status === 'passed' || status === 'failed') {
            for (const prev of state.validations) {
              if (prev.type === type && prev.command === command && prev.supersededBy === null) {
                prev.supersededBy = id
              }
            }
          }
          state.validations.push(validation)
          const counts = validation.passed !== null ? '（' + validation.passed + '通过/' + validation.failed + '失败）' : ''
          commit('task_validation_record', id + ' ' + type + ' ' + status + counts + (command ? ' · ' + command : ''))
          return { ok: true, revision, validation }
        },
      },
      {
        name: 'task_set_next_actions',
        description: '整体替换"下一步动作"列表。',
        properties: {
          actions: { type: 'array', items: { type: 'string' }, description: '新的下一步动作列表' },
        },
        required: ['actions'],
        async execute(args) {
          const blocked = needTask(); if (blocked) return blocked
          if (!Array.isArray(args.actions)) return { ok: false, error: 'actions 必须是数组' }
          state.nextActions = args.actions.map(String)
          commit('task_set_next_actions', '更新下一步: ' + (state.nextActions.join('; ') || '(空)'))
          return { ok: true, revision, nextActions: state.nextActions }
        },
      },
      {
        name: 'task_complete',
        description: '请求完成任务。运行时门禁会检查：仍有 open/in_progress 的事项、最新验证存在失败、或完全没有验证记录时，返回 blocked 并列出原因。不要假装完成。',
        properties: {},
        async execute() {
          const blocked = needTask(); if (blocked) return blocked
          const blockers = []
          const open = state.issues.filter((i) => i.status === 'open' || i.status === 'in_progress')
          if (open.length) blockers.push('未解决事项: ' + open.map((i) => i.id).join(', '))
          const failed = [...latestValidations().values()].filter((v) => v.status === 'failed')
          if (failed.length) blockers.push('最新验证失败: ' + failed.map((v) => v.id).join(', '))
          if (latestValidations().size === 0) blockers.push('还没有任何验证记录')
          if (blockers.length) {
            state.status = 'blocked'
            commit('task_complete', '完成被拒绝：' + blockers.join('；'))
            return { ok: false, revision, blockers }
          }
          state.status = 'completed'
          commit('task_complete', '任务完成')
          return { ok: true, revision, status: state.status }
        },
      },
      {
        name: 'task_rollback',
        description: '把当前状态回滚到某个历史修订（toRevision 为 1..当前 revision）。快照来自每次提交，回滚后 revision 继续单调递增（追加一条回滚记录）。',
        properties: {
          toRevision: { type: 'integer', description: '目标修订号' },
        },
        required: ['toRevision'],
        async execute(args) {
          const blocked = needTask(); if (blocked) return blocked
          const toRevision = Number(args.toRevision)
          const snap = snapshots[toRevision]
          if (!snap) return { ok: false, error: '没有 R' + toRevision + ' 的快照（可用 1..' + revision + '）' }
          const restored = clone(snap)
          state.taskId = restored.taskId
          state.goal = restored.goal
          state.status = restored.status
          state.plan = restored.plan
          state.issues = restored.issues
          state.validations = restored.validations
          state.nextActions = restored.nextActions
          commit('task_rollback', '回滚到 R' + toRevision)
          return { ok: true, revision, status: state.status }
        },
      },
      {
        name: 'task_status',
        description: '读取当前任务真相（revision、状态、计划、事项、验证、下一步、最近 Delta 与历史）。',
        properties: {},
        async execute() {
          return view()
        },
      },
    ]

    for (const t of tools) {
      const def = harness.defineTool({
        name: t.name,
        description: t.description,
        parameters: { type: 'object', properties: t.properties, required: t.required || [] },
        output: {
          schema: { type: 'object', additionalProperties: true },
          render(args, value) {
            return [{ type: 'text', text: JSON.stringify(value, null, 2) }]
          },
        },
        execute: t.execute,
      })
      ctx.effect(() => harness.registerTool(ctx, def))
    }

    ctx.effect(() => harness.handle('get-state', async () => view()))
  },
}
