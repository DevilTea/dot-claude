#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { resolve, sep } from 'node:path'

const WRAPPERS = new Set(['command', 'builtin', 'env', 'sudo', 'time', 'timeout', 'nice', 'nohup', 'xargs', 'exec'])
const KEYWORDS = new Set(['then', 'do', 'else', 'elif', 'if', 'while', 'until', '!', '{'])
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash'])
const GIT_VALUE_OPTIONS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--config-env'])
const COMMIT_VALUE_OPTIONS = new Set([
  '--message', '--file', '--author', '--date', '--template', '--reuse-message', '--reedit-message',
  '--fixup', '--squash', '--cleanup', '--trailer', '--pathspec-from-file',
])

const OPT_OUT = 'dot-claude.allowDefaultBranchCommits'
const NO_VERIFY = 'git commit --no-verify / -n skips the repository checks. Commit without it; if a hook fails, fix what it reports, or show the user the output and let them decide.'

const ENTER_SUBSHELL = Symbol('enter subshell')
const LEAVE_SUBSHELL = Symbol('leave subshell')

const basename = word => word.split('/').pop()

function stripHeredocs(command) {
  const kept = []
  const pending = []
  for (const line of command.split('\n')) {
    if (pending.length) {
      if (line.trim() === pending[0]) pending.shift()
      continue
    }
    kept.push(line)
    for (const match of line.matchAll(/(?<!<)<<-?\s*(['"]?)([A-Za-z_]\w*)\1/g)) pending.push(match[2])
  }
  return kept.join('\n')
}

function splitCommands(source) {
  const commands = []
  let words = []
  let word = null
  let inBackticks = false
  const endWord = () => { if (word !== null) words.push(word); word = null }
  const endCommand = () => { endWord(); if (words.length) commands.push(words); words = [] }

  for (let i = 0; i < source.length; i++) {
    const char = source[i]
    if (char === '\\') {
      if (source[++i] !== '\n') word = (word ?? '') + (source[i] ?? '')
    }
    else if (char === '\'') {
      const end = source.indexOf('\'', i + 1)
      word = (word ?? '') + source.slice(i + 1, end < 0 ? undefined : end)
      i = end < 0 ? source.length : end
    }
    else if (char === '"') {
      word ??= ''
      while (++i < source.length && source[i] !== '"') {
        if (source[i] === '\\') i++
        word += source[i] ?? ''
      }
    }
    else if (char === '#' && word === null) {
      while (i + 1 < source.length && source[i + 1] !== '\n') i++
    }
    else if (char === '&' && (source[i - 1] === '>' || source[i + 1] === '>')) word = (word ?? '') + char
    else if (';&|()`\n'.includes(char)) {
      endCommand()
      if (char === '`') inBackticks = !inBackticks
      if (char === '(' || (char === '`' && inBackticks)) commands.push(ENTER_SUBSHELL)
      else if (char === ')' || char === '`') commands.push(LEAVE_SUBSHELL)
    }
    else if (/\s/.test(char)) endWord()
    else word = (word ?? '') + char
  }
  endCommand()
  return commands
}

function commitSkipsHooks(args) {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === '--') return false
    if (/^--no-veri(?:fy?)?$/.test(arg)) return true
    if (COMMIT_VALUE_OPTIONS.has(arg)) i++
    else if (/^-[^-]/.test(arg)) {
      for (let j = 1; j < arg.length; j++) {
        if (arg[j] === 'n') return true
        if ('mFCct'.includes(arg[j])) {
          if (j === arg.length - 1) i++
          break
        }
        if ('Su'.includes(arg[j])) break
      }
    }
  }
  return false
}

function git(cwd, ...args) {
  const run = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' })
  return run.status === 0 ? run.stdout.trim() : null
}

function isTemporary(path) {
  return [tmpdir(), '/tmp'].filter(existsSync).some(dir => path.startsWith(realpathSync(dir) + sep))
}

function resolveDirectory(cwd, path) {
  if (cwd === null || /[$*?]/.test(path)) return null
  return resolve(cwd, path.replace(/^~(?=\/|$)/, homedir()))
}

function currentBranch(state, cwd) {
  return state.branches.has(cwd) ? state.branches.get(cwd) : git(cwd, 'symbolic-ref', '--short', 'HEAD')
}

function setBranch(state, cwd, branch) {
  state.previousBranches.set(cwd, currentBranch(state, cwd))
  state.branches.set(cwd, branch)
}

function previousBranch(state, cwd) {
  if (state.previousBranches.has(cwd)) return state.previousBranches.get(cwd)
  return git(cwd, 'rev-parse', '--abbrev-ref', '@{-1}')
}

function trackSwitch(state, cwd, subcommand, args) {
  const create = args.findIndex(arg => /^(?:-[cCbB]|--create|--force-create|--orphan)$/.test(arg))
  if (create >= 0) return setBranch(state, cwd, args[create + 1])
  if (args.includes('--')) return
  if (args.includes('--detach')) return setBranch(state, cwd, null)
  if (args.includes('-')) return setBranch(state, cwd, previousBranch(state, cwd))
  const name = args.find(arg => !arg.startsWith('-'))
  if (name && (subcommand === 'switch' || git(cwd, 'show-ref', '--verify', 'refs/heads/' + name))) setBranch(state, cwd, name)
}

function defaultBranchProblem(state, cwd, configArgs) {
  const root = git(cwd, 'rev-parse', '--show-toplevel')
  if (!root || isTemporary(root) || !git(cwd, 'rev-parse', '--verify', 'HEAD')) return null
  if (git(cwd, 'rev-parse', '--verify', 'MERGE_HEAD')) return null
  if (git(cwd, ...configArgs, 'config', '--type=bool', '--get', OPT_OUT) === 'true') return null
  const branch = currentBranch(state, cwd)
  const remoteDefault = git(cwd, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD')?.replace(/^origin\//, '')
  if (!branch || !(remoteDefault ? branch === remoteDefault : ['main', 'master'].includes(branch))) return null
  return 'This commit would land on the default branch "' + branch + '". Run `git switch -c <work-branch>` first. Only if the user explicitly asked to commit here: `git -c ' + OPT_OUT + '=true commit ...`.'
}

function findProblem(command, state) {
  const outerDirectories = []
  for (const words of splitCommands(stripHeredocs(command))) {
    if (words === ENTER_SUBSHELL) {
      outerDirectories.push(state.cwd)
      continue
    }
    if (words === LEAVE_SUBSHELL) {
      if (outerDirectories.length) state.cwd = outerDirectories.pop()
      continue
    }
    const problem = inspectWords(words, state)
    if (problem) return problem
  }
  return null
}

function inspectWords(words, state) {
  let start = 0
  while (start < words.length && (KEYWORDS.has(words[start]) || /^[A-Za-z_]\w*=/.test(words[start]))) start++
  if (WRAPPERS.has(basename(words[start] ?? ''))) {
    const next = words.findIndex((word, i) => i > start && (basename(word) === 'git' || SHELLS.has(basename(word))))
    if (next < 0) return null
    start = next
  }
  const program = basename(words[start] ?? '')
  if (program === 'cd') {
    state.cwd = resolveDirectory(state.cwd, words[start + 1] ?? '~')
    return null
  }
  if (program === 'eval') return findProblem(words.slice(start + 1).join(' '), state)
  if (SHELLS.has(program)) {
    const flag = words.findIndex((word, i) => i > start && /^-[a-z]*c$/.test(word))
    return flag > 0 ? findProblem(words[flag + 1] ?? '', { ...state }) : null
  }
  if (program !== 'git') return null

  let { cwd } = state
  const configArgs = []
  let i = start + 1
  while (words[i]?.startsWith('-')) {
    if (words[i] === '-C') cwd = resolveDirectory(cwd, words[i + 1] ?? '')
    if (words[i] === '-c') configArgs.push('-c', words[i + 1] ?? '')
    i += GIT_VALUE_OPTIONS.has(words[i]) ? 2 : 1
  }
  const args = words.slice(i + 1)
  if (['switch', 'checkout'].includes(words[i]) && cwd) trackSwitch(state, cwd, words[i], args)
  if (words[i] !== 'commit') return null
  if (commitSkipsHooks(args)) return NO_VERIFY
  return cwd && defaultBranchProblem(state, cwd, configArgs)
}

const { tool_input: input, cwd } = JSON.parse(readFileSync(0, 'utf8'))
const problem = findProblem(input?.command ?? '', { cwd: cwd ?? null, branches: new Map(), previousBranches: new Map() })
if (problem) {
  console.log(JSON.stringify({
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: problem },
  }))
}
