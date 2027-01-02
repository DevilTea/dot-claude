import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

function decide(script, toolInput, cwd) {
  const path = fileURLToPath(new URL(script, import.meta.url))
  const run = spawnSync(process.execPath, [path], { input: JSON.stringify({ tool_input: toolInput, cwd }), encoding: 'utf8' })
  assert.equal(run.status, 0, run.stderr)
  return run.stdout ? JSON.parse(run.stdout).hookSpecificOutput.permissionDecision : 'pass'
}

const denied = [
  'git commit --no-verify -m "wip"',
  'git commit -m "wip" --no-verify',
  'git commit -n -m wip',
  'git commit -anm wip',
  'git commit --no-veri -m wip',
  'cd /repo && rm a.ts && git add b.ts && git commit -q --no-verify -m "wip: effects"',
  'git -C /repo -c user.name=t commit -n',
  'GIT_EDITOR=true git commit -n',
  'if true; then git commit -n; fi',
  'timeout 60 git commit -n',
  'bash -lc "git commit --no-verify -m x"',
  'git commit -m "$(cat <<\'EOF\'\nit\'s done\nEOF\n)" --no-verify',
  'git commit \\\n  --no-verify -m x',
]
const allowed = [
  'git commit -m "wip"',
  'git commit -am next',
  'git commit -mnope',
  'git commit -m "explain why --no-verify is banned"',
  'git commit -m --no-verify',
  'git commit -m "$(cat <<\'EOF\'\ndon\'t use git commit --no-verify\nEOF\n)"',
  'git commit -F - <<EOF\ngit commit -n\nEOF',
  'cat > t.sh <<\'EOF\'\ngit commit --no-verify\nEOF',
  'git commit -uno -m x',
  'git commit -m x -- -n',
  'git commit -m x # --no-verify',
  'git commit -m x 2>&1 | head -n 5',
  'git log -n 3 && git commit -m x',
  'grep -rn "git commit --no-verify" src',
  'echo git commit -n',
  'git push --no-verify',
]
for (const command of denied) test(`denies: ${command}`, () => assert.equal(decide('git-commit.mjs', { command }), 'deny'))
for (const command of allowed) test(`passes: ${command}`, () => assert.equal(decide('git-commit.mjs', { command }), 'pass'))

for (const [input, expected] of [
  [{ prompt: 'x' }, 'deny'],
  [{ subagent_type: 'Explore' }, 'deny'],
  [{ model: 'opus' }, 'deny'],
  [{ model: 'sonnet' }, 'deny'],
  [{ model: 'opus', effort: 'high' }, 'pass'],
  [{ model: 'haiku', subagent_type: 'Explore' }, 'pass'],
  [{ subagent_type: 'fork' }, 'pass'],
  [{ model: 'fable', effort: 'high' }, 'ask'],
  [{ model: 'sonnet', effort: 'low' }, 'ask'],
]) test(`agent ${JSON.stringify(input)} → ${expected}`, () => assert.equal(decide('agent-model.mjs', input), expected))

function git(cwd, ...args) {
  const run = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8' })
  assert.equal(run.status, 0, run.stderr)
}

function createRepository(parent, branch) {
  const path = mkdtempSync(join(parent, '.dot-claude-test-'))
  after(() => rmSync(path, { recursive: true, force: true }))
  git(path, 'init', '-q', '-b', branch)
  return path
}

const outsideTemporary = homedir()
const empty = createRepository(outsideTemporary, 'main')
const temporary = createRepository(tmpdir(), 'main')
const onMain = createRepository(outsideTemporary, 'main')
const onTrunk = createRepository(outsideTemporary, 'trunk')
for (const path of [temporary, onMain, onTrunk]) git(path, 'commit', '-q', '--allow-empty', '-m', 'init')
git(onMain, 'branch', 'work')
git(onTrunk, 'update-ref', 'refs/remotes/origin/trunk', 'HEAD')
git(onTrunk, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk')
const onWork = createRepository(outsideTemporary, 'work')
git(onWork, 'commit', '-q', '--allow-empty', '-m', 'init')
const switched = createRepository(outsideTemporary, 'main')
git(switched, 'commit', '-q', '--allow-empty', '-m', 'init')
git(switched, 'switch', '-q', '-c', 'work')
const merging = createRepository(outsideTemporary, 'main')
git(merging, 'commit', '-q', '--allow-empty', '-m', 'init')
writeFileSync(join(merging, '.git/MERGE_HEAD'), readFileSync(join(merging, '.git/refs/heads/main')))

for (const [name, cwd, command, expected] of [
  ['main', onMain, 'git commit -m x', 'deny'],
  ['remote default branch', onTrunk, 'git commit -m x', 'deny'],
  ['git -C', outsideTemporary, 'git -C ' + onMain + ' commit -m x', 'deny'],
  ['cd', outsideTemporary, 'cd ' + onMain + ' && git add a && git commit -m x', 'deny'],
  ['switch back to main', onWork, 'git switch main && git commit -m x', 'deny'],
  ['file checkout', onMain, 'git checkout README.md && git commit -m x', 'deny'],
  ['switch - to main', switched, 'git switch - && git commit -m x', 'deny'],
  ['checkout - to main', switched, 'git checkout - && git commit -m x', 'deny'],
  ['switch away and - back', onMain, 'git switch work && git switch - && git commit -m x', 'deny'],
  ['- to work branch', switched, 'git switch main && git switch - && git commit -m x', 'pass'],
  ['cd in subshell', onMain, '(cd /tmp && true) && git commit -m x', 'deny'],
  ['cd in command substitution', onMain, 'X=$(cd /tmp && pwd); git commit -m x', 'deny'],
  ['cd in backticks', onMain, 'X=`cd /tmp && pwd`; git commit -m x', 'deny'],
  ['commit inside subshell', outsideTemporary, '(cd ' + onMain + ' && git commit -m x)', 'deny'],
  ['switch in subshell', onMain, '(git switch work) && git commit -m x', 'pass'],
  ['cd in group', onMain, '{ cd /tmp; } && git commit -m x', 'pass'],
  ['work branch', onWork, 'git commit -m x', 'pass'],
  ['switch -c', onMain, 'git switch -c topic && git commit -m x', 'pass'],
  ['checkout -b', onMain, 'git checkout -b topic && git commit -m x', 'pass'],
  ['existing branch', onMain, 'git checkout work && git commit -m x', 'pass'],
  ['one-off opt-out', onMain, 'git -c dot-claude.allowDefaultBranchCommits=true commit -m x', 'pass'],
  ['first commit', empty, 'git commit -m x', 'pass'],
  ['temporary repository', temporary, 'git commit -m x', 'pass'],
  ['merge in progress', merging, 'git commit --no-edit', 'pass'],
  ['unresolvable directory', onMain, 'cd "$REPO" && git commit -m x', 'pass'],
  ['other command', onMain, 'git status', 'pass'],
]) test('default branch, ' + name + ' → ' + expected, () => assert.equal(decide('git-commit.mjs', { command }, cwd), expected))
