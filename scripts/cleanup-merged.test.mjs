import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('cleanup-merged.mjs', import.meta.url))

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'cleanup-merged-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const repo = join(root, 'repo')
  const worktree = join(root, 'worktree')
  const git = (...args) => {
    const run = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: repo, encoding: 'utf8' })
    assert.equal(run.status, 0, run.stderr)
    return run.stdout.trim()
  }
  const commit = (file, content, cwd = repo) => {
    writeFileSync(join(cwd, file), content)
    git('-C', cwd, 'add', '-f', file)
    git('-C', cwd, 'commit', '-q', '-m', file)
  }
  mkdirSync(repo)
  spawnSync('git', ['init', '-q', '--bare', '-b', 'main', join(root, 'origin.git')])
  git('init', '-q', '-b', 'main')
  commit('.gitignore', 'node_modules\n.env\n')
  git('remote', 'add', 'origin', join(root, 'origin.git'))
  git('push', '-q', '-u', 'origin', 'main')
  git('remote', 'set-head', 'origin', 'main')
  git('worktree', 'add', '-q', '-b', 'work', worktree)
  commit('a.txt', 'a\n', worktree)
  commit('b.txt', 'b\n', worktree)
  git('push', '-q', 'origin', 'work')
  return {
    repo,
    worktree,
    git,
    commit,
    run: (args = ['work'], cwd = repo) => spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8' }),
    refs: () => git('for-each-ref', '--format=%(refname)').split('\n').filter(ref => ref.endsWith('/work')),
    remoteHasWork: () => git('ls-remote', 'origin', 'refs/heads/work') !== '',
  }
}

function assertCleaned(s, run) {
  assert.equal(run.status, 0, run.stderr)
  assert.deepEqual(s.refs(), [])
  assert.equal(s.remoteHasWork(), false)
  assert.equal(existsSync(s.worktree), false)
}

function assertKept(s, run, reason) {
  assert.equal(run.status, 1)
  assert.match(run.stderr, reason)
  assert.deepEqual(s.refs(), ['refs/heads/work', 'refs/remotes/origin/work'])
  assert.equal(existsSync(s.worktree), true)
}

test('removes worktree, local and remote branch after a fast-forward merge', (t) => {
  const s = setup(t)
  mkdirSync(join(s.worktree, 'node_modules'))
  writeFileSync(join(s.worktree, 'node_modules/x'), '')
  s.git('merge', '-q', '--ff-only', 'work')
  s.git('push', '-q', 'origin', 'main')
  assertCleaned(s, s.run())
})

test('recognizes a squash merge even after the target moved on', (t) => {
  const s = setup(t)
  s.git('merge', '-q', '--squash', 'work')
  s.git('commit', '-q', '-m', 'squash')
  s.commit('later.txt', 'later\n')
  s.git('push', '-q', 'origin', 'main')
  assertCleaned(s, s.run())
})

test('keeps an unmerged branch', (t) => {
  const s = setup(t)
  assertKept(s, s.run(), /not fully merged/)
})

test('keeps a branch with a commit added after the merge', (t) => {
  const s = setup(t)
  s.git('merge', '-q', '--ff-only', 'work')
  s.git('push', '-q', 'origin', 'main')
  s.commit('c.txt', 'c\n', s.worktree)
  assertKept(s, s.run(), /not fully merged/)
})

for (const file of ['notes.txt', '.env']) {
  test(`keeps a worktree containing ${file}`, (t) => {
    const s = setup(t)
    s.git('merge', '-q', '--ff-only', 'work')
    s.git('push', '-q', 'origin', 'main')
    writeFileSync(join(s.worktree, file), 'x')
    const run = s.run()
    assertKept(s, run, /would be lost/)
    assert.ok(run.stderr.includes(file))
  })
}

test('keeps a locked worktree', (t) => {
  const s = setup(t)
  s.git('merge', '-q', '--ff-only', 'work')
  s.git('worktree', 'lock', s.worktree)
  assertKept(s, s.run(), /locked/)
})

test('refuses to remove the worktree it runs in', (t) => {
  const s = setup(t)
  s.git('merge', '-q', '--ff-only', 'work')
  assertKept(s, s.run(['work'], s.worktree), /from outside/)
})

test('keeps the remote branch until the merge is pushed', (t) => {
  const s = setup(t)
  s.git('merge', '-q', '--ff-only', 'work')
  const run = s.run()
  assert.equal(run.status, 1)
  assert.match(run.stderr, /Kept origin\/work/)
  assert.equal(s.remoteHasWork(), true)
})

test('refuses the default branch', (t) => {
  const s = setup(t)
  assert.match(s.run(['main']).stderr, /Refusing/)
})

function fetchOnlyMain(s) {
  s.git('config', 'remote.origin.fetch', '+refs/heads/main:refs/remotes/origin/main')
  s.git('update-ref', '-d', 'refs/remotes/origin/work')
}

test('deletes the remote branch when the clone only fetches main', (t) => {
  const s = setup(t)
  fetchOnlyMain(s)
  s.git('merge', '-q', '--ff-only', 'work')
  s.git('push', '-q', 'origin', 'main')
  assertCleaned(s, s.run())
})

test('keeps an unmerged remote commit that the clone never fetched', (t) => {
  const s = setup(t)
  fetchOnlyMain(s)
  s.git('merge', '-q', '--ff-only', 'work')
  s.git('push', '-q', 'origin', 'main')
  const other = join(s.repo, '..', 'other')
  s.git('clone', '-q', '-b', 'work', join(s.repo, '..', 'origin.git'), other)
  s.commit('c.txt', 'c\n', other)
  s.git('-C', other, 'push', '-q', 'origin', 'work')
  const run = s.run()
  assert.equal(run.status, 1)
  assert.match(run.stderr, /Kept origin\/work/)
  assert.equal(s.remoteHasWork(), true)
})
