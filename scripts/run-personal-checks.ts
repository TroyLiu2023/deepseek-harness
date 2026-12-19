/**
 * Requirement checks for this fork's own changes, in one command: `pnpm run test:personal`.
 *
 * Run it after `git sync-upstream` and `pnpm run build`, before pushing `personal/main`.
 * Every group runs even when an earlier one fails, and the exit code is non-zero when any
 * group fails. `--no-browser` skips the one group that needs Playwright Chromium.
 *
 * Each group names the files that encode a requirement of a personal commit. A file that
 * moved during a sync is reported instead of silently running nothing.
 */

import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'

/** One Vitest invocation and what it needs. */
interface Group {
  readonly name: string
  readonly title: string
  readonly config?: string
  readonly files: readonly string[]
  /** Test-name filter; only the Desktop specs use one, to select their `personal:` checks. */
  readonly filter?: string
  /** Needs the built `lib/` output. */
  readonly built?: boolean
  /** Needs Playwright Chromium. */
  readonly browser?: boolean
}

const GROUPS: readonly Group[] = [
  {
    name: 'desktop',
    title: 'Linux window icon, close-to-quit, and the launcher flags',
    files: ['apps/desktop/tests/main-startup.spec.ts', 'apps/desktop/tests/dev.spec.ts'],
    filter: 'personal:',
  },
  {
    name: 'unit',
    title: 'session/load, session/list, and Workspace accounting inside the packages',
    files: [
      'packages/acp/acp/tests/load.spec.ts',
      'packages/acp/acp/tests/list.spec.ts',
      'packages/acp/acp/tests/accounting.spec.ts',
      'packages/workspace/workspace-accounting',
      'packages/workspace/workspace/tests/workspace.spec.ts',
      'packages/bundle/acp-app/tests/acp-app.spec.ts',
    ],
  },
  {
    name: 'e2e',
    title: 'the shipped acp profile over real stdio, from source',
    config: 'vitest.e2e.config.ts',
    files: [
      'apps/cli/tests/profiles/acp/tests/control-surface.e2e.ts',
      'apps/cli/tests/profiles/acp/tests/acp.e2e.ts',
      'apps/cli/tests/profiles/acp/tests/personal-accounting.e2e.ts',
    ],
  },
  {
    name: 'snapshot',
    title: 'the recorded ACP protocol scenarios',
    config: 'vitest.snapshot.config.ts',
    files: ['snapshots/acp/acp.snapshot.ts'],
  },
  {
    name: 'built',
    title: 'a built acp process, then the built Web profile on the same Harness home',
    config: 'vitest.expected.config.ts',
    files: ['apps/cli/tests/profiles/web/tests/personal-accounting.expected.e2e.ts'],
    built: true,
  },
  {
    name: 'browser',
    title: 'the Web sidebar listing an ACP-created session under its project',
    config: 'vitest.web.config.ts',
    files: ['apps/web/tests/workspace-accounting.e2e.ts'],
    built: true,
    browser: true,
  },
]

const BUILT_BIN = 'apps/cli/lib/bin.js'
const skipBrowser = process.argv.includes('--no-browser')
// Under `pnpm run`, npm_execpath is the package manager script; Node runs it.
const packageManager = process.env.npm_execpath
const command = packageManager === undefined ? 'pnpm' : process.execPath
const commandPrefix = packageManager === undefined ? [] : [packageManager]

const summary: string[] = []
let failures = 0

for (const group of GROUPS) {
  if (group.browser === true && skipBrowser) {
    summary.push(`SKIP  ${group.name}: ${group.title}`)
    continue
  }
  process.stdout.write(`\n━━━ ${group.name}: ${group.title} ━━━\n`)
  const missing = group.files.filter(file => !existsSync(file))
  if (missing.length > 0) {
    summary.push(`FAIL  ${group.name}: missing ${missing.join(', ')}; update scripts/run-personal-checks.ts`)
    failures += 1
    continue
  }
  if (group.built === true && !existsSync(BUILT_BIN)) {
    summary.push(`FAIL  ${group.name}: ${BUILT_BIN} is missing; run pnpm run build first`)
    failures += 1
    continue
  }
  const result = spawnSync(command, [
    ...commandPrefix, 'exec', 'vitest', 'run',
    ...(group.config === undefined ? [] : ['--config', group.config]),
    ...group.files,
    ...(group.filter === undefined ? [] : ['-t', group.filter]),
  ], { stdio: 'inherit' })
  const passed = result.status === 0
  if (!passed) failures += 1
  summary.push(`${passed ? 'PASS' : 'FAIL'}  ${group.name}: ${group.title}`)
}

process.stdout.write(`\n━━━ personal checks ━━━\n${summary.join('\n')}\n`)
process.exitCode = failures === 0 ? 0 : 1
