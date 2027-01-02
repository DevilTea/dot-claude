#!/usr/bin/env node
// PreToolUse (Agent): require an explicit model and, except for Haiku, effort; ask the user before Fable or Sonnet.
// Workflow scripts spawn agents without this tool call, so they are not covered.
import { readFileSync } from 'node:fs'

function checkAgent({ model, effort, subagent_type: type } = {}) {
  if (type === 'fork') return null
  if (!model) {
    return ['deny', 'Set `model` explicitly on every Agent call: `opus` by default, `haiku` only for low-judgment search. See the delegation-presets skill.']
  }
  if (!effort && !/haiku/i.test(model)) {
    return ['deny', 'Set `effort` explicitly on every Agent call that does not use Haiku. See the delegation-presets skill for the level each kind of work uses.']
  }
  if (/fable|sonnet/i.test(model)) return ['ask', `This subagent would run on ${model}, which the delegation rules do not use by default.`]
  return null
}

const result = checkAgent(JSON.parse(readFileSync(0, 'utf8')).tool_input)
if (result) {
  const [permissionDecision, permissionDecisionReason] = result
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision, permissionDecisionReason } }))
}
