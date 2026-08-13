import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const {
  CodexProjectSessionRouter,
  CODEX_PROJECT_DYNAMIC_TOOLS,
  __testables
} = require('../electron/ipc/codex-project-session-router.js')

assert.deepEqual(
  CODEX_PROJECT_DYNAMIC_TOOLS.map((tool) => tool.name),
  [
    'find_codex_project_sessions',
    'bind_codex_project',
    'get_codex_project_binding',
    'unbind_codex_project',
    'get_open_git_task_status',
    'list_running_codex_tasks',
    'restart_open_git',
    'dispatch_codex_project_task'
  ]
)

for (const text of [
  '当前任务状态',
  '刚才任务执行到哪了？',
  '这个任务还在排队吗',
  'api-go 当前任务进展怎么样',
  '看下所有进行中的codex任务',
  '有哪些正在运行的 Codex 会话？',
  '现在还有什么在跑',
  '现在有什么任务在跑',
  '还有哪些任务在执行',
  '任务呢',
  '刚才那个呢',
  'current task status'
]) {
  assert.equal(
    __testables.isCoordinatorStatusQuery(text),
    true,
    `coordinator status query should stay in the main session: ${text}`
  )
}
for (const text of [
  '检查 api-go 当前代码状态并修复测试',
  '查看仓库日志并分析报错',
  '继续处理绑定项目里的构建失败',
  '修改代码里的任务状态字段'
]) {
  assert.equal(
    __testables.isCoordinatorStatusQuery(text),
    false,
    `project work should remain dispatchable: ${text}`
  )
}

const rpcCalls = []
const executions = []
const restartRequests = []
const queueNotices = []
const storeValues = new Map()
const apiProjectDir = fs.mkdtempSync(
  path.join(os.tmpdir(), 'opengit-managed-api-')
)
const service = {
  store: {
    get(key, fallback) {
      return storeValues.has(key) ? storeValues.get(key) : fallback
    },
    set(key, value) {
      storeValues.set(key, structuredClone(value))
    }
  },
  sessions: new Map([
    ['feishu:work:oc_api', {
      id: 'feishu:work:oc_api',
      threadId: 'thread-main'
    }]
  ]),
  getSession(sessionId) {
    return this.sessions.get(sessionId) || null
  },
  activeTasksByThreadId: new Map(),
  managedProjectTurns: new Map([
    ['thread-api-managed', {}]
  ]),
  processingProjectThreadIds: new Set(),
  requestApplicationRestart: (activeTask) => {
    restartRequests.push(activeTask)
    return {
      status: 'restart_pending',
      message: 'OpenGit 将在本条回复完成后重启。'
    }
  },
  request: async (method, params) => {
    rpcCalls.push({ method, params })
    throw new Error(`project lookup must not inspect Codex defaults: ${method}`)
  },
  enqueueCodexProjectTask: async (payload) => {
    executions.push({
      threadId: payload.threadId,
      cwd: payload.cwd,
      task: payload.task
    })
    if (payload.knownActive) {
      await payload.onQueued?.({
        threadId: payload.threadId,
        reason: 'known-active-thread',
        queueLength: 1
      })
    }
    await payload.onStarted?.({ threadId: payload.threadId })
    return {
      threadId: payload.threadId,
      turnId: `turn-${executions.length}`,
      status: 'completed',
      text: `已执行：${payload.task}`,
      messages: [`已执行：${payload.task}`],
      queuedForActiveThread: (
        payload.threadId === 'thread-api-managed'
      )
    }
  },
  executeCodexProjectTask: async (payload) => {
    executions.push(payload)
    return {
      threadId: payload.threadId || `new:${path.basename(payload.cwd)}`,
      turnId: `turn-${executions.length}`,
      status: 'completed',
      text: `已执行：${payload.task}`,
      messages: [`已执行：${payload.task}`],
      createdNewSession: payload.createNew === true
    }
  }
}
let now = 1_000_000
const router = new CodexProjectSessionRouter({
  service,
  now: () => now
})
const activeTask = {
  jobId: 'job-main-route',
  sessionId: 'feishu:work:oc_api',
  threadId: 'thread-main',
  text: '看下 api-go，然后继续修复支付接口',
  source: 'feishu',
  onAgentMessage: async (message) => {
    queueNotices.push(message)
  },
  metadata: {
    connectionId: 'work',
    chatId: 'oc_api'
  }
}
service.activeTasksByThreadId.set('thread-main', activeTask)

router.registerManagedProjectSession({
  cwd: apiProjectDir,
  threadId: 'thread-api-managed',
  title: 'api-go'
})

const apiCandidates = await router.findProjectSessions({
  projectQuery: 'api-go'
})
assert.deepEqual(
  apiCandidates.map((candidate) => candidate.threadId),
  ['thread-api-managed'],
  'project lookup must return only the app-managed project session'
)
assert.equal(apiCandidates[0].status, 'running')
assert.equal(
  rpcCalls.length,
  0,
  'project lookup must not read the Codex global/default session inventory'
)

const queued = await router.dispatchProjectTask({
  projectQuery: 'api-go',
  task: '继续修复支付接口',
  activeTask
})
assert.equal(queued.status, 'completed')
assert.equal(queued.reusedExistingSession, true)
assert.equal(queued.queuedForActiveThread, true)
assert.equal(queueNotices.length, 1)
assert.match(queueNotices[0].text, /当前任务已排队/)
assert.deepEqual(executions[0], {
  threadId: 'thread-api-managed',
  cwd: apiProjectDir,
  task: '继续修复支付接口'
})

service.managedProjectTurns.clear()
activeTask.text = '继续修复测试'
const reused = await router.dispatchProjectTask({
  projectQuery: 'api-go',
  task: '继续修复测试',
  activeTask
})
assert.equal(reused.status, 'completed')
assert.equal(reused.reusedExistingSession, true)
assert.deepEqual(executions[1], {
  threadId: 'thread-api-managed',
  cwd: apiProjectDir,
  task: '继续修复测试'
})

const projectDir = fs.mkdtempSync(
  path.join(os.tmpdir(), 'opengit-project-router-')
)
try {
  const created = await router.dispatchProjectTask({
    projectQuery: 'brand-new-project',
    task: '初始化项目',
    cwd: projectDir,
    activeTask
  })
  assert.equal(created.status, 'completed')
  assert.equal(created.createdNewSession, true)
  assert.deepEqual(executions[2], {
    cwd: projectDir,
    task: '初始化项目',
    createNew: true
  })
  assert.equal(
    storeValues.get('codex-project-sessions-v1')
      .some((session) => (
        session.cwd === projectDir
        && session.threadId === `new:${path.basename(projectDir)}`
      )),
    true,
    'new project sessions must be persisted in the app-owned registry'
  )

  const restoredRouter = new CodexProjectSessionRouter({
    service,
    now: () => now + 1
  })
  const restored = await restoredRouter.findProjectSessions({
    projectQuery: projectDir
  })
  assert.equal(restored[0].threadId, `new:${path.basename(projectDir)}`)

  const pathRequired = await router.dispatchProjectTask({
    projectQuery: 'missing-project',
    task: '检查项目',
    activeTask
  })
  assert.equal(pathRequired.status, 'project_path_required')
  assert.equal(executions.length, 3)

  activeTask.text = '只查询会话'
  const toolResult = await router.handleToolCall({
    threadId: 'thread-main',
    tool: 'find_codex_project_sessions',
    arguments: {
      projectQuery: 'api-go'
    }
  })
  assert.equal(toolResult.success, true)
  assert.equal(
    JSON.parse(toolResult.contentItems[0].text).sessions[0].threadId,
    'thread-api-managed'
  )
} finally {
  fs.rmSync(projectDir, { recursive: true, force: true })
}

activeTask.text = '当前任务状态'
const executionCountBeforeStatusQuery = executions.length
const blockedStatusDispatch = await router.handleToolCall({
  threadId: 'thread-main',
  tool: 'dispatch_codex_project_task',
  arguments: {
    projectQuery: 'api-go',
    task: '查询当前任务状态'
  }
})
assert.equal(blockedStatusDispatch.success, true)
assert.equal(
  JSON.parse(blockedStatusDispatch.contentItems[0].text).status,
  'coordinator_status_query'
)
assert.equal(
  executions.length,
  executionCountBeforeStatusQuery,
  'a current-task status query must never enter a project session'
)
service.getActiveTasksForSession = () => [
  activeTask,
  {
    jobId: 'job-project-waiting',
    sessionId: activeTask.sessionId,
    text: '继续修复 api-go 支付接口',
    createdAt: 900,
    projectRoute: {
      projectQuery: 'api-go',
      threadId: 'thread-api-running',
      title: 'api-go 接口修复',
      status: 'queued',
      queued: true
    }
  }
]
const coordinatorStatusResult = await router.handleToolCall({
  threadId: 'thread-main',
  tool: 'get_open_git_task_status',
  arguments: {}
})
assert.equal(coordinatorStatusResult.success, true)
assert.equal(
  JSON.parse(coordinatorStatusResult.contentItems[0].text).status,
  'busy'
)
assert.equal(
  JSON.parse(coordinatorStatusResult.contentItems[0].text)
    .tasks[0].projectRoute.status,
  'queued'
)

const globalStatusCalls = []
const globalCallerTask = {
  jobId: 'job-global-query',
  sessionId: 'feishu:work:oc_global',
  threadId: 'thread-global-worker',
  text: '看下所有进行中的 Codex 任务'
}
const globalService = {
  sessions: new Map([
    ['feishu:work:oc_global', {
      id: 'feishu:work:oc_global',
      threadId: 'thread-global-main',
      title: '全局状态查询'
    }],
    ['feishu:work:oc_project', {
      id: 'feishu:work:oc_project',
      threadId: 'thread-project-main',
      title: '项目群'
    }]
  ]),
  getSession(sessionId) {
    return this.sessions.get(sessionId) || null
  },
  activeTasks: new Map([
    [globalCallerTask.jobId, globalCallerTask],
    ['job-open-git-project', {
      jobId: 'job-open-git-project',
      sessionId: 'feishu:work:oc_project',
      threadId: 'thread-project-worker',
      text: '继续修复 api-go',
      createdAt: 700,
      projectRoute: {
        projectQuery: 'api-go',
        threadId: 'thread-project-target',
        title: 'api-go 修复',
        status: 'running',
        updatedAt: 900
      }
    }]
  ]),
  activeTasksByThreadId: new Map([
    [globalCallerTask.threadId, globalCallerTask]
  ]),
  sessionQueues: new Map([
    ['feishu:work:oc_project', [{
      jobId: 'job-open-git-queued',
      sessionId: 'feishu:work:oc_project',
      text: '随后执行回归测试',
      createdAt: 800
    }]]
  ]),
  request: async (method, params) => {
    globalStatusCalls.push({ method, params })
    if (method === 'thread/list') return {
      data: [{
        id: 'thread-codex-content',
        name: 'content_studio',
        cwd: '/tmp/content_studio',
        updatedAt: 995,
        recencyAt: 900,
        status: { type: 'active' }
      }],
      nextCursor: null
    }
    throw new Error(`unexpected method: ${method}`)
  }
}
const globalRouter = new CodexProjectSessionRouter({
  service: globalService,
  now: () => 1_000_000,
  sessionStateSource: {
    listRunningThreads: async () => ({
      available: true,
      openRolloutCount: 4,
      inspectedThreadCount: 4,
      errors: [],
      threads: [
        {
          id: 'thread-codex-content',
          title: 'content_studio',
          cwd: '/tmp/content_studio',
          updatedAt: 995,
          lifecycle: {
            at: 900,
            status: 'running',
            turnId: 'turn-content'
          }
        },
        {
          id: 'thread-codex-medical',
          title: 'medical_sci_ai',
          cwd: '/tmp/medical_sci_ai',
          updatedAt: 996,
          lifecycle: {
            at: 850,
            status: 'running',
            turnId: 'turn-medical'
          }
        },
        {
          id: 'thread-project-target',
          title: 'api-go duplicate',
          cwd: '/tmp/api-go',
          lifecycle: { at: 800, status: 'running' }
        },
        {
          id: 'thread-global-worker',
          title: 'current status query',
          cwd: '/tmp',
          lifecycle: { at: 999, status: 'running' }
        }
      ]
    })
  }
})
const globalStatusResult = await globalRouter.handleToolCall({
  threadId: globalCallerTask.threadId,
  tool: 'list_running_codex_tasks',
  arguments: {}
})
assert.equal(globalStatusResult.success, true)
const globalStatus = JSON.parse(globalStatusResult.contentItems[0].text)
assert.equal(globalStatus.status, 'busy')
assert.equal(globalStatus.runningTaskCount, 3)
assert.equal(globalStatus.queuedTaskCount, 1)
assert.equal(globalStatus.openGitTaskCount, 2)
assert.equal(globalStatus.nativeTaskCount, 2)
assert.deepEqual(
  globalStatus.tasks.map((task) => task.title),
  ['api-go 修复', '项目群', 'medical_sci_ai', 'content_studio']
)
assert.equal(
  globalStatusCalls.some(({ method }) => method === 'thread/turns/list'),
  false,
  'global status must not infer activity from interrupted turns'
)
assert.deepEqual(
  globalStatus.tasks
    .filter((task) => task.threadId === 'thread-project-target')
    .map((task) => task.source),
  ['open_git'],
  'OpenGit project tasks must not be duplicated as native tasks'
)

const truncatedThreads = Array.from({ length: 25 }, (_, index) => ({
  id: `thread-truncated-${index}`,
  name: `running ${index}`,
  cwd: `/tmp/running-${index}`,
  updatedAt: 995 - index,
  recencyAt: 995 - index,
  status: { type: 'active' }
}))
const truncatedRouter = new CodexProjectSessionRouter({
  service: {
    sessions: new Map(),
    activeTasks: new Map([[globalCallerTask.jobId, globalCallerTask]]),
    sessionQueues: new Map(),
    getSession: () => null,
    request: async (method) => {
      if (method === 'thread/list') return { data: [], nextCursor: null }
      throw new Error(`unexpected method: ${method}`)
    }
  },
  now: () => 1_000_000,
  sessionStateSource: {
    listRunningThreads: async () => ({
      available: true,
      openRolloutCount: 25,
      inspectedThreadCount: 25,
      errors: [],
      threads: truncatedThreads.map((thread) => ({
        ...thread,
        lifecycle: { at: thread.updatedAt, status: 'running' }
      }))
    })
  }
})
const truncatedStatus = await truncatedRouter.listRunningCodexTasks(
  globalCallerTask
)
assert.equal(truncatedStatus.status, 'busy')
assert.equal(truncatedStatus.nativeTaskCount, 25)
assert.equal(truncatedStatus.globalScan.truncated, false)
assert.equal(truncatedStatus.globalScan.totalCandidateCount, 25)
assert.equal(truncatedStatus.globalScan.checkedCandidateCount, 25)

const unavailableRouter = new CodexProjectSessionRouter({
  service: {
    sessions: new Map(),
    activeTasks: new Map([[globalCallerTask.jobId, globalCallerTask]]),
    sessionQueues: new Map(),
    getSession: () => null,
    request: async () => {
      throw new Error('native status unavailable')
    }
  },
  now: () => 1_000_000,
  sessionStateSource: {
    listRunningThreads: async () => ({
      available: false,
      threads: [],
      openRolloutCount: 0,
      inspectedThreadCount: 0,
      errors: ['native status unavailable']
    })
  }
})
const unavailableStatus = await unavailableRouter.listRunningCodexTasks(
  globalCallerTask
)
assert.equal(unavailableStatus.status, 'unavailable')
assert.match(unavailableStatus.message, /不能据此判断/)

const restartToolResult = await router.handleToolCall({
  threadId: 'thread-main',
  tool: 'restart_open_git',
  arguments: {}
})
assert.equal(restartToolResult.success, true)
assert.equal(
  JSON.parse(restartToolResult.contentItems[0].text).status,
  'restart_pending'
)
assert.deepEqual(restartRequests, [activeTask])

router.cleanup()
fs.rmSync(apiProjectDir, { recursive: true, force: true })
console.log('codex project session router assertions passed')
