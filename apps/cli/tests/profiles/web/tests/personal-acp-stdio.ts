/**
 * Minimal ACP client for the built `acp` profile: newline-delimited JSON-RPC over the
 * process's stdio, the way an automation client launches `dsh --profile acp`. It exists
 * because the session-snapshot launcher runs from source and fixes its own Harness home.
 */

import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveExampleLaunch } from '@deepseek-ai/dsh-loader-smoke'
import type { TestContext } from 'vitest'

const repoRoot = fileURLToPath(new URL('../../../../../../', import.meta.url))

/** One JSON-RPC response from the agent. */
interface RpcReply {
  readonly id?: number
  readonly result?: unknown
  readonly error?: { readonly code?: number; readonly message?: string }
}

/** The deferred answer of one request. */
type PendingReply = ReturnType<typeof Promise.withResolvers<RpcReply>>

/** Where the built profile runs. */
export interface BuiltAcpOptions {
  readonly home: string
  readonly cwd: string
  /** Loader rows applied through a `--patch` file after the profile's own patches. */
  readonly overlay?: readonly unknown[]
}

/**
 * Create one session through the built `acp` profile, then let the process exit.
 * @param test - Owning Vitest case; cancelling it ends the process.
 * @param options - Harness home, working directory of the session, and optional overlay rows.
 * @returns The id of the created session.
 */
export async function createSessionWithBuiltAcp(test: TestContext, options: BuiltAcpOptions): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'acp-personal-stdio-'))
  test.onTestFinished(() => rm(directory, { recursive: true, force: true }))
  const patch = options.overlay === undefined ? undefined : join(directory, 'overlay.json')
  if (patch !== undefined) await writeFile(patch, JSON.stringify(options.overlay))
  const launch = resolveExampleLaunch({
    srcBin: join(repoRoot, 'apps/cli/src/bin.ts'),
    mode: 'lib',
    configArgs: ['--profile', 'acp', ...(patch === undefined ? [] : ['--patch', patch])],
    env: {
      NODE_OPTIONS: undefined,
      NODE_PATH: undefined,
      TSX_TSCONFIG_PATH: undefined,
      DSH_HOME: options.home,
      DSH_AGENTS_HOME: join(directory, '.agents'),
      DSH_TELEMETRY_DISABLED: '1',
      // The profile boots without a model call; the key only satisfies the adapter's startup check.
      DEEPSEEK_API_KEY: 'sk-dummy-for-boot',
      NODE_NO_WARNINGS: '1',
    },
  })
  test.signal.throwIfAborted()
  const child = spawn(launch.command, ['--no-experimental-strip-types', ...launch.args], {
    cwd: directory,
    env: { ...process.env, ...launch.env },
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  let stderr = ''
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk })
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    child.once('close', (code, signal) => { resolve({ code, signal }) })
  })
  test.signal.addEventListener('abort', () => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL') }, { once: true })

  let buffered = ''
  let nextId = 0
  const waiting = new Map<number, PendingReply>()
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    buffered += chunk
    let newline = buffered.indexOf('\n')
    while (newline !== -1) {
      const line = buffered.slice(0, newline)
      buffered = buffered.slice(newline + 1)
      const reply = line.trim() === '' ? undefined : JSON.parse(line) as RpcReply
      const waiter = reply?.id === undefined ? undefined : waiting.get(reply.id)
      if (waiter !== undefined) {
        waiting.delete(reply!.id!)
        waiter.resolve(reply!)
      }
      newline = buffered.indexOf('\n')
    }
  })
  /** Send one request and settle with its result; a process exit rejects everything still waiting. */
  const request = (method: string, params: unknown): Promise<unknown> => {
    test.signal.throwIfAborted()
    const id = ++nextId
    const reply = Promise.withResolvers<RpcReply>()
    waiting.set(id, reply)
    void exited.then(() => { reply.reject(new Error(`acp exited before answering ${method}\n${stderr}`)) })
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
    return reply.promise.then((answer) => {
      if (answer.error !== undefined) throw new Error(`${method} failed: ${JSON.stringify(answer.error)}`)
      return answer.result
    })
  }

  try {
    // ACP 1: the agent answers with the version both sides support.
    await request('initialize', { protocolVersion: 1, clientCapabilities: {} })
    const created = await request('session/new', { cwd: options.cwd, mcpServers: [] }) as { sessionId: string }
    child.stdin.end()
    const outcome = await exited
    if (outcome.code !== 0) throw new Error(`acp exited with ${String(outcome.code ?? outcome.signal)}\n${stderr}`)
    return created.sessionId
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    await exited
  }
}
