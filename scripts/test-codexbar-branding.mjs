import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const probe = spawnSync(process.execPath, ['-e', `
  const main = require('./electron/ipc/codex-main-session.js')
  const router = require('./electron/ipc/codex-project-session-router.js')
  process.stdout.write(JSON.stringify({
    instructions: main.MAIN_SESSION_INSTRUCTIONS,
    tools: router.CODEX_PROJECT_DYNAMIC_TOOLS
  }))
`], {
  cwd: repoRoot,
  encoding: 'utf8',
  env: {
    ...process.env,
    CODEXBAR_STANDALONE: '1'
  }
})

assert.equal(probe.status, 0, probe.stderr || 'CodexBar branding probe failed')
const runtime = JSON.parse(probe.stdout)
const serializedRuntime = JSON.stringify(runtime)

assert.doesNotMatch(
  serializedRuntime,
  /open[\s_-]?git/i,
  'CodexBar prompts and dynamic tool definitions must not expose OpenGit branding'
)
assert.match(runtime.instructions, /你是 CodexBar 内置的持久 Codex 路由协调会话/)
assert.deepEqual(
  runtime.tools.map((tool) => tool.name),
  [
    'find_codex_project_sessions',
    'bind_codex_project',
    'get_codex_project_binding',
    'unbind_codex_project',
    'get_codexbar_task_status',
    'list_running_codex_tasks',
    'restart_codexbar',
    'dispatch_codex_project_task'
  ]
)

console.log('codexbar branding assertions passed')
