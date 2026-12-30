import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

function decide(script, toolInput) {
  const path = fileURLToPath(new URL(script, import.meta.url))
  const run = spawnSync(process.execPath, [path], { input: JSON.stringify({ tool_input: toolInput }), encoding: 'utf8' })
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
for (const command of denied) test(`denies: ${command}`, () => assert.equal(decide('git-no-verify.mjs', { command }), 'deny'))
for (const command of allowed) test(`passes: ${command}`, () => assert.equal(decide('git-no-verify.mjs', { command }), 'pass'))

for (const [input, expected] of [
  [{ prompt: 'x' }, 'deny'],
  [{ subagent_type: 'Explore' }, 'deny'],
  [{ model: 'opus' }, 'pass'],
  [{ model: 'haiku', subagent_type: 'Explore' }, 'pass'],
  [{ subagent_type: 'fork' }, 'pass'],
  [{ model: 'fable' }, 'ask'],
  [{ model: 'sonnet' }, 'ask'],
]) test(`agent ${JSON.stringify(input)} → ${expected}`, () => assert.equal(decide('agent-model.mjs', input), expected))
