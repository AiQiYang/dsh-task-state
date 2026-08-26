// ============================================================================
// dsh-task-state · Client 半部
//
// 用法：把本文件内容【原样】粘贴到 cordis_define 的 code.client 字段。
// 说明：本文件是纯 JavaScript 函数体，返回一个 Cordis Plugin 对象；
//      不使用 JSX / import / TypeScript（React 由运行时注入）。
//      面板挂载在 conversation.input.dock 槽位（id: 'taskstate'），
//      默认折叠为一行摘要，点击展开完整状态；内部各分区渐进披露。
// ============================================================================

return {
  inject: ['timer'],
  apply(ctx) {
    const slots = ctx.get('slots')
    if (slots === undefined) return

    ctx.effect(() => styles.insert(`
.ts-card{font:12px/1.55 -apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;border:1px solid rgba(127,127,127,.35);border-radius:10px;padding:8px 12px;margin:6px 0 2px;background:rgba(127,127,127,.06);color:inherit;max-width:760px}
.ts-empty{display:flex;gap:8px;align-items:center;color:inherit;opacity:.75;flex-wrap:wrap}
.ts-muted{opacity:.6}
.ts-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px}
.ts-head{display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-weight:600}
.ts-clickable{cursor:pointer;user-select:none;border-radius:6px}
.ts-clickable:hover{background:rgba(127,127,127,.09)}
.ts-caret{width:14px;flex:none;text-align:center;opacity:.6;font-size:10px}
.ts-id{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:#7c3aed}
.ts-rev{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:inherit;opacity:.7}
.ts-goal{font-weight:400;opacity:.85;min-width:60px;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ts-summary-chips{display:flex;gap:4px;flex:none}
.ts-delta{margin-top:6px;display:flex;gap:6px;align-items:baseline;opacity:.9}
.ts-delta-op{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:#2563eb;font-weight:600}
.ts-sec{margin-top:6px;border-top:1px dashed rgba(127,127,127,.25);padding-top:6px}
.ts-sec summary{cursor:pointer;font-weight:600;margin-bottom:4px;user-select:none}
.ts-bar{height:4px;border-radius:2px;background:rgba(127,127,127,.2);margin:2px 0 6px;overflow:hidden}
.ts-bar-fill{height:100%;background:#22c55e;border-radius:2px}
.ts-row{display:flex;gap:6px;align-items:baseline;padding:1px 0;flex-wrap:wrap}
.ts-pmark{width:12px;text-align:center}
.ts-p-done{color:#22c55e}
.ts-p-in_progress{color:#f59e0b}
.ts-p-todo{color:inherit;opacity:.5}
.ts-badge{font-size:10px;line-height:1;padding:2px 5px;border-radius:99px;white-space:nowrap}
.ts-k-issue{background:rgba(127,127,127,.2)}
.ts-k-risk{background:rgba(245,158,11,.18);color:#b45309}
.ts-k-decision{background:rgba(124,58,237,.15);color:#7c3aed}
.ts-ist-open{background:rgba(239,68,68,.15);color:#dc2626}
.ts-ist-in_progress{background:rgba(245,158,11,.18);color:#b45309}
.ts-ist-resolved{background:rgba(34,197,94,.16);color:#15803d}
.ts-ist-superseded{background:rgba(37,99,235,.14);color:#2563eb}
.ts-ist-invalidated{background:rgba(127,127,127,.18);color:inherit;text-decoration:line-through}
.ts-sev{font-size:10px;opacity:.55}
.ts-sev-high{color:#dc2626;opacity:.9}
.ts-v-passed{background:rgba(34,197,94,.16);color:#15803d}
.ts-v-failed{background:rgba(239,68,68,.15);color:#dc2626}
.ts-v-running{background:rgba(127,127,127,.18)}
.ts-s-idle{background:rgba(127,127,127,.2)}
.ts-s-in_progress{background:rgba(37,99,235,.14);color:#2563eb}
.ts-s-validating{background:rgba(245,158,11,.18);color:#b45309}
.ts-s-blocked{background:rgba(239,68,68,.15);color:#dc2626}
.ts-s-completed{background:rgba(34,197,94,.16);color:#15803d}
.ts-hist-op{color:#2563eb;opacity:.8}
`))

    const STATUS_TEXT = { idle: '空闲', in_progress: '进行中', validating: '验证中', blocked: '受阻', completed: '已完成' }
    const ISSUE_STATUS_TEXT = { open: '未解决', in_progress: '处理中', resolved: '已解决', superseded: '已替代', invalidated: '已失效' }
    const KIND_TEXT = { issue: '问题', risk: '风险', decision: '决定' }
    const VALIDATION_TEXT = { unit_test: '单元测试', integration_test: '集成测试', compile: '编译', lint: '静态检查', other: '其他' }

    function TaskPanel() {
      const [view, setView] = React.useState(null)
      const [expanded, setExpanded] = React.useState(false)

      React.useEffect(() => {
        let alive = true
        const load = async () => {
          try {
            const v = await host.call('get-state')
            if (alive) setView(v)
          } catch (err) { /* host 尚未就绪，下一轮重试 */ }
        }
        load()
        const stop = ctx.timer.interval(load, 2000)
        return () => { alive = false; stop() }
      }, [])

      if (view === null) {
        return React.createElement('div', { className: 'ts-card ts-empty' }, '任务状态面板加载中…')
      }
      if (!view.taskId) {
        return React.createElement('div', { className: 'ts-card ts-empty' },
          React.createElement('span', null, '还没有结构化任务。'),
          React.createElement('span', { className: 'ts-muted' }, '让 Agent 调用 task_start 后，这里会显示「当前真相」。'),
        )
      }

      const donePlan = view.plan.filter((p) => p.status === 'done').length
      const openIssues = view.issues.filter((i) => i.status === 'open' || i.status === 'in_progress')
      const failedValidations = view.validations.filter((v) => v.status === 'failed' && !v.supersededBy)
      const delta = view.lastDelta

      const summaryChips = []
      if (openIssues.length) summaryChips.push(React.createElement('span', { className: 'ts-badge ts-ist-open', key: 'o' }, '未解决 ' + openIssues.length))
      if (failedValidations.length) summaryChips.push(React.createElement('span', { className: 'ts-badge ts-v-failed', key: 'f' }, '验证失败 ' + failedValidations.length))

      const head = React.createElement('div', {
        className: 'ts-head ts-clickable',
        onClick: () => setExpanded(!expanded),
        role: 'button',
        tabIndex: 0,
        onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setExpanded(!expanded) } },
        key: 'head',
      },
        React.createElement('span', { className: 'ts-caret' }, expanded ? '▾' : '▸'),
        React.createElement('span', { className: 'ts-id' }, view.taskId),
        React.createElement('span', { className: 'ts-rev' }, 'R' + view.revision),
        React.createElement('span', { className: 'ts-badge ts-s-' + view.status }, STATUS_TEXT[view.status] || view.status),
        React.createElement('span', { className: 'ts-goal', title: view.goal }, view.goal),
        summaryChips.length ? React.createElement('span', { className: 'ts-summary-chips' }, ...summaryChips) : null,
      )

      // 折叠态：只有一行摘要
      if (!expanded) {
        return React.createElement('div', { className: 'ts-card' }, head)
      }

      const children = [head]

      if (delta) {
        children.push(React.createElement('div', { className: 'ts-delta', key: 'delta' },
          React.createElement('span', { className: 'ts-delta-op' }, '本轮 R' + delta.revision + ' · ' + delta.op),
          React.createElement('span', null, delta.summary),
        ))
      }

      if (view.plan.length) {
        children.push(React.createElement('details', { className: 'ts-sec', key: 'plan', open: true },
          React.createElement('summary', null, '计划 ' + donePlan + '/' + view.plan.length),
          React.createElement('div', { className: 'ts-bar' },
            React.createElement('div', { className: 'ts-bar-fill', style: { width: (view.plan.length ? (donePlan / view.plan.length) * 100 : 0) + '%' } }),
          ),
          ...view.plan.map((p) => React.createElement('div', { className: 'ts-row', key: p.id },
            React.createElement('span', { className: 'ts-pmark ts-p-' + p.status }, p.status === 'done' ? '✓' : p.status === 'in_progress' ? '…' : '○'),
            React.createElement('span', { className: 'ts-mono' }, p.id),
            React.createElement('span', null, p.title),
          )),
        ))
      }

      if (view.issues.length) {
        children.push(React.createElement('details', { className: 'ts-sec', key: 'issues' },
          React.createElement('summary', null, '问题 · 风险 · 决定（' + view.issues.length + '）'),
          ...view.issues.map((i) => React.createElement('div', { className: 'ts-row', key: i.id },
            React.createElement('span', { className: 'ts-badge ts-k-' + i.kind }, KIND_TEXT[i.kind] || i.kind),
            React.createElement('span', { className: 'ts-mono' }, i.id),
            React.createElement('span', { className: 'ts-badge ts-ist-' + i.status }, ISSUE_STATUS_TEXT[i.status] || i.status),
            React.createElement('span', { className: 'ts-sev' + (i.severity === 'high' ? ' ts-sev-high' : '') }, i.severity),
            React.createElement('span', null, i.title),
            i.evidenceRefs.length ? React.createElement('span', { className: 'ts-muted ts-mono' }, i.evidenceRefs.join(', ')) : null,
            i.note ? React.createElement('span', { className: 'ts-muted' }, i.note) : null,
          )),
        ))
      }

      if (view.validations.length) {
        children.push(React.createElement('details', { className: 'ts-sec', key: 'validations' },
          React.createElement('summary', null, '验证结果（' + view.validations.length + '）'),
          ...view.validations.map((v) => React.createElement('div', { className: 'ts-row', key: v.id },
            React.createElement('span', { className: 'ts-mono' }, v.id),
            React.createElement('span', null, VALIDATION_TEXT[v.type] || v.type),
            React.createElement('span', { className: 'ts-badge ts-v-' + v.status }, v.status === 'passed' ? '通过' : v.status === 'failed' ? '失败' : '运行中'),
            v.passed !== null ? React.createElement('span', { className: 'ts-mono' }, v.passed + '/' + v.failed) : null,
            v.command ? React.createElement('span', { className: 'ts-muted ts-mono' }, v.command) : null,
            v.supersededBy ? React.createElement('span', { className: 'ts-muted' }, '已被 ' + v.supersededBy + ' 替代') : null,
          )),
        ))
      }

      if (view.nextActions.length) {
        children.push(React.createElement('details', { className: 'ts-sec', key: 'next' },
          React.createElement('summary', null, '下一步'),
          ...view.nextActions.map((a, idx) => React.createElement('div', { className: 'ts-row', key: idx },
            React.createElement('span', { className: 'ts-mono' }, (idx + 1) + '.'),
            React.createElement('span', null, a),
          )),
        ))
      }

      if (view.history.length) {
        children.push(React.createElement('details', { className: 'ts-sec', key: 'history' },
          React.createElement('summary', null, '证据与历史（' + view.history.length + ' 条，折叠）'),
          ...view.history.map((h) => React.createElement('div', { className: 'ts-row', key: h.revision },
            React.createElement('span', { className: 'ts-mono' }, 'R' + h.revision),
            React.createElement('span', { className: 'ts-mono ts-hist-op' }, h.op),
            React.createElement('span', null, h.summary),
          )),
        ))
      }

      return React.createElement('div', { className: 'ts-card' }, ...children)
    }

    slots.inject('conversation.input.dock', () => slots.register(
      { name: 'conversation.input.dock', id: 'taskstate', order: 30, label: '任务状态' },
      (props) => React.createElement(TaskPanel, null),
    ))
  },
}
