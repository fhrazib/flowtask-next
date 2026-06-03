# Orchestrator Agent Specification

> **Dev-time document for Claude Code / Kilocode.**
> This file has NO runtime role. It teaches the AI assistant the agent pattern
> so it can scaffold new agents correctly when you run `/add-agent`.

---

## Pattern: Orchestrator-Worker

```
User message
    ↓
orchestrator.js  (LLM call: intent classification)
    ├── intent = "simple"     → runAgenticLoop() directly (CRUD)
    ├── intent = "scheduling" → schedulerAgent.js
    ├── intent = "priority"   → priorityAgent.js
    └── intent = "both"       → Promise.all([schedulerAgent, priorityAgent])
                                    ↓
                               synthesis LLM call → SSE stream to user
```

---

## Key Invariants (never break these)

1. **Always go through `llmClient.js`** — never import Anthropic SDK directly in agents
2. **Agents do NOT stream** — they return structured data; only orchestrator streams
3. **Agents have their own context** — never pass the full conversation history to a sub-agent
4. **Parallel when independent** — use `Promise.all()` when agents don't depend on each other
5. **Agents return JSON** — system prompt must instruct agent to return only JSON, no markdown

---

## Agent Contract

Every worker agent must export one function:

```js
export async function run<AgentName>Agent({ userMessage, tasks, ...options }) {
  // 1. Build a focused message for this agent
  // 2. Call runAgenticLoop() — no streaming (accumulate with onChunk)
  // 3. Parse JSON result
  // 4. Return structured object OR graceful fallback on parse failure
}
```

### Required return shape

```js
{
  // agent-specific fields...
  raw: string,  // always include raw LLM output for debugging
}
```

---

## File Locations

| File | Purpose |
|---|---|
| `backend/src/agents/orchestrator.js` | Brain — routes intent, runs parallel agents, synthesizes |
| `backend/src/agents/schedulerAgent.js` | Specialist — time-blocking logic |
| `backend/src/agents/priorityAgent.js` | Specialist — urgency ranking |
| `backend/src/agents/devLoopAgent.js` | Dev loop — Day 7 |

---

## How to Add a New Agent (Day 7+)

Use the `/add-agent` command in Kilocode. It will:
1. Create `backend/src/agents/<name>Agent.js` with the correct contract
2. Register the intent in `orchestrator.js` classifier prompt
3. Add the routing case in `runOrchestrator()`

---

## Intent Classifier — Current Intents

| Intent | Triggers | Agent |
|---|---|---|
| `simple` | CRUD: create/read/update/delete/reschedule | None — direct loop |
| `scheduling` | Time blocks, when to work, arrange tasks | schedulerAgent |
| `priority` | What to work on first, urgency, ranking | priorityAgent |
| `both` | Plan my day, organize tasks, help with today | Both in parallel |

---

## SSE Events Emitted (Day 4 additions)

```
{ type: "agent_intent",   intent: "scheduling|priority|both|simple" }
{ type: "agent_start",    agents: ["scheduler", "priority"] }
{ type: "agent_complete" }
```

Frontend uses these to show a "consulting agents..." indicator.
