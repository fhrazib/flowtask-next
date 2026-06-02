# Command: Add Agent
> Use this when asked to create a new sub-agent in this project.

## Usage (in Claude Code chat)
```
/add-agent <name> <responsibility>
```
Example: `/add-agent deadline "warns user when tasks are overdue"`

## What This Command Does
Creates a new agent file following the project's agent pattern.

## Steps Claude Code Should Follow
1. Create `backend/src/agents/<name>Agent.js`
2. Follow the same structure as `schedulerAgent.js` or `priorityAgent.js`
3. Export a single async function: `run({ tasks, userMemory, onChunk })`
4. Register it in `orchestrator.js` under the appropriate intent
5. Add a checklist item in `TASKS.md`

## Agent File Template
```javascript
/**
 * <Name>Agent.js — <Responsibility>
 * Called by orchestrator.js when intent matches.
 */
import { runAgenticLoop } from '../llm/llmClient.js';
import { TASK_TOOLS } from '../tools/taskTools.js';

export async function run({ tasks, userMemory, onChunk }) {
  // Agents always use runAgenticLoop() — never re-implement the tool loop
  return runAgenticLoop({
    system: `You are a specialized agent responsible for: <responsibility>`,
    messages: [{ role: 'user', content: JSON.stringify({ tasks, userMemory }) }],
    tools: TASK_TOOLS,
    onChunk,
  });
}
```

## Rule
Agents never call llmClient.complete() or llmClient.stream() directly.
Always use runAgenticLoop() so tool execution and hooks are guaranteed.