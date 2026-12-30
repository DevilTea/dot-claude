#!/usr/bin/env node
// PreToolUse (Bash): deny `git commit --no-verify` / `-n`.
// Guards against habit, not evasion: git aliases, script files and core.hooksPath overrides are not inspected.
import { readFileSync } from 'node:fs'

const WRAPPERS = new Set(['command', 'builtin', 'env', 'sudo', 'time', 'timeout', 'nice', 'nohup', 'xargs', 'exec'])
const KEYWORDS = new Set(['then', 'do', 'else', 'elif', 'if', 'while', 'until', '!', '{'])
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash'])
const GIT_VALUE_OPTIONS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--config-env'])
const COMMIT_VALUE_OPTIONS = new Set([
  '--message', '--file', '--author', '--date', '--template', '--reuse-message', '--reedit-message',
  '--fixup', '--squash', '--cleanup', '--trailer', '--pathspec-from-file',
])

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
    else if (';&|()`\n'.includes(char)) endCommand()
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

function skipsCommitHooks(command) {
  return splitCommands(stripHeredocs(command)).some((words) => {
    let start = 0
    while (start < words.length && (KEYWORDS.has(words[start]) || /^[A-Za-z_]\w*=/.test(words[start]))) start++
    if (WRAPPERS.has(basename(words[start] ?? ''))) {
      const next = words.findIndex((word, i) => i > start && (basename(word) === 'git' || SHELLS.has(basename(word))))
      if (next < 0) return false
      start = next
    }
    const program = basename(words[start] ?? '')
    if (program === 'eval') return skipsCommitHooks(words.slice(start + 1).join(' '))
    if (SHELLS.has(program)) {
      const flag = words.findIndex((word, i) => i > start && /^-[a-z]*c$/.test(word))
      return flag > 0 && skipsCommitHooks(words[flag + 1] ?? '')
    }
    if (program !== 'git') return false
    let i = start + 1
    while (words[i]?.startsWith('-')) i += GIT_VALUE_OPTIONS.has(words[i]) ? 2 : 1
    return words[i] === 'commit' && commitSkipsHooks(words.slice(i + 1))
  })
}

const { tool_input: input } = JSON.parse(readFileSync(0, 'utf8'))
if (skipsCommitHooks(input?.command ?? '')) {
  console.log(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: 'git commit --no-verify / -n skips the repository checks. Commit without it; if a hook fails, fix what it reports, or show the user the output and let them decide.',
    },
  }))
}
