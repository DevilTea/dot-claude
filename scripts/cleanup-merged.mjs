#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { basename, sep } from 'node:path'
import { parseArgs } from 'node:util'

const REGENERABLE = new Set([
  'node_modules', 'dist', 'build', 'coverage', '.turbo', '.nuxt', '.output', '.next', '.cache', '.vite', '.DS_Store',
])

const fail = (message) => {
  console.error(message)
  process.exit(1)
}
const tryGit = (...args) => spawnSync('git', args, { encoding: 'utf8' })
const git = (...args) => {
  const run = tryGit(...args)
  if (run.status !== 0) fail(`git ${args.join(' ')} failed:\n${run.stderr}`)
  return run.stdout.trim()
}
const revision = ref => tryGit('rev-parse', '--verify', '--quiet', `${ref}^{commit}`).stdout.trim()

function fetchRemoteTip(name) {
  const tip = git('ls-remote', 'origin', `refs/heads/${name}`).split(/\s/)[0]
  if (tip) git('fetch', '--quiet', 'origin', `refs/heads/${name}`)
  return tip
}

function contains(target, tip) {
  if (!target) return false
  if (tryGit('merge-base', '--is-ancestor', tip, target).status === 0) return true
  const merged = tryGit('merge-tree', '--write-tree', target, tip)
  return merged.status === 0 && merged.stdout.trim() === git('rev-parse', `${target}^{tree}`)
}

function listWorktrees() {
  return git('worktree', 'list', '--porcelain').split('\n\n').map((block, index) => {
    const field = name => block.split('\n').find(line => line === name || line.startsWith(`${name} `))?.slice(name.length + 1)
    return { path: field('worktree'), ref: field('branch'), locked: field('locked') !== undefined, main: index === 0 }
  })
}

function worktreeProblem({ path, locked, main }) {
  if (main) return `it is checked out in the main worktree ${path}; switch to another branch first`
  if (locked) return `worktree ${path} is locked`
  if (`${realpathSync(process.cwd())}${sep}`.startsWith(`${realpathSync(path)}${sep}`)) return `run this from outside worktree ${path}`
  const leftovers = git('-C', path, 'status', '--porcelain', '--ignored').split('\n').filter(Boolean)
    .filter(line => !(line.startsWith('!! ') && REGENERABLE.has(basename(line.slice(3)))))
  return leftovers.length ? `worktree ${path} has files that would be lost:\n${leftovers.join('\n')}` : null
}

const { values, positionals: [branch] } = parseArgs({ allowPositionals: true, options: { into: { type: 'string' } } })
if (!branch) fail('Usage: cleanup-merged.mjs <branch> [--into <target>]')

const hasOrigin = git('remote').split('\n').includes('origin')
if (hasOrigin) git('fetch', '--quiet', '--prune', 'origin')
const defaultBranch = tryGit('symbolic-ref', '--short', 'refs/remotes/origin/HEAD').stdout.trim().replace(/^origin\//, '')
  || ['main', 'master'].find(name => revision(`refs/heads/${name}`))
const target = values.into ?? defaultBranch
if (!target) fail('Cannot determine the target branch; pass --into <target>.')
if ([target, defaultBranch, 'main', 'master'].includes(branch)) fail(`Refusing to delete ${branch}.`)

const localTarget = revision(`refs/heads/${target}`)
const remoteTarget = hasOrigin ? fetchRemoteTip(target) : ''
const localTip = revision(`refs/heads/${branch}`)
const remoteTip = hasOrigin ? fetchRemoteTip(branch) : ''
if (!localTip && !remoteTip) fail(`Branch ${branch} does not exist.`)

if (localTip) {
  if (!contains(localTarget, localTip) && !contains(remoteTarget, localTip)) fail(`${branch} is not fully merged into ${target}; nothing was deleted.`)
  const worktree = listWorktrees().find(({ ref }) => ref === `refs/heads/${branch}`)
  const problem = worktree && worktreeProblem(worktree)
  if (problem) fail(`Kept ${branch}: ${problem}`)
  if (worktree) {
    git('worktree', 'remove', worktree.path)
    console.log(`Removed worktree ${worktree.path}`)
  }
  git('branch', '-D', branch)
  console.log(`Deleted local branch ${branch} (was ${localTip})`)
}
if (remoteTip) {
  if (!contains(remoteTarget, remoteTip)) fail(`Kept origin/${branch}: not fully merged into origin/${target}.`)
  git('push', '--quiet', `--force-with-lease=refs/heads/${branch}:${remoteTip}`, 'origin', `:refs/heads/${branch}`)
  console.log(`Deleted remote branch origin/${branch} (was ${remoteTip})`)
}
