# Command: /add-agent

> **Kilocode slash command.**
> Scaffolds a new specialist agent following the FlowTask agent contract.
> Run this in Kilocode when you need to add a new worker agent to the orchestrator.

---

## Usage

```
/add-agent <name> "<what it does>" "<intent keyword>"
```

**Example:**
```
/add-agent focus "Identifies deep work blocks and protects them from interruption" "focus"
```

---

## What This Command Does

Given `/add-agent focus "..." "focus"`, Kilocode will:

### 1. Create `backend/src/agents/focusAgent.js`

```js
/**
 * focusAgent.js — <what it does>
 * Agentic Concept #4: MULTI-AGENT ORCHESTRATION — worker agent
 */
import { runAgenticLoop } from '../llm/llmClient.js';
import { TASK_TOOLS } from '../tools/taskTools.js';

const FOCUS_SYSTEM_PROMPT = `You are a focus specialist. Your ONLY job is <what it does>.

YOUR OUTPUT FORMAT:
Return ONLY a JSON object:
{
  // agent-specific fields
  "raw": "..."
}`;

const FOCUS_TOOLS = TASK_TOOLS.filter(t => ['get_tasks'].includes(t.name));

export async function runFocusAgent({ userMessage, tasks = [] }) {
  let rawResult = '';

  await runAgenticLoop({
    messages: [{ role: 'user', content: `${userMessage}\n\nTasks: ${JSON.stringify(tasks)}` }],
    system: FOCUS_SYSTEM_PROMPT,
    tools: FOCUS_TOOLS,
    onChunk: (text) => { rawResult += text; },
    onToolUse: ({ name }) => console.log(`[focusAgent] Tool: ${name}`),
  });

  try {
    return { ...JSON.parse(rawResult.replace(/```json|```/g, '').trim()), raw: rawResult };
  } catch {
    return { raw: rawResult };
  }
}
```

### 2. Update `orchestrator.js` classifier prompt

Add to the EXAMPLES section:
```
"Enter focus mode"     → focus
"Protect deep work"    → focus
```

Add to intent list:
```
- "focus" → user wants to identify and protect deep work time
```

### 3. Add routing case in `runOrchestrator()`

```js
import { runFocusAgent } from './focusAgent.js';

// In the routing section:
} else if (intent === 'focus') {
  focusResult = await runFocusAgent({ userMessage, tasks });
}
```

### 4. Add to synthesis context

```js
if (focusResult) {
  parts.push(`FOCUS AGENT RESULT:\n${JSON.stringify(focusResult, null, 2)}`);
}
```

---

## Rules for New Agents

- System prompt must say: return ONLY JSON, no markdown
- Always include a `raw` field in the return value
- Always include a try/catch with graceful fallback
- Never import Anthropic SDK directly — always use `llmClient.js`
- Never pass full conversation history — only pass relevant context
- Agent should NOT stream (no onChunk to SSE — accumulate internally)
