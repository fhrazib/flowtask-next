# Agent: Orchestrator
> Spec for Claude Code when working on the orchestrator pattern.

## Role
Receives every user chat message, classifies intent, routes to the right sub-agent or handles directly.

## Intent → Agent Routing
| User says | Intent | Routed to |
|-----------|--------|-----------|
| "plan my day" / "/plan" | PLAN | schedulerAgent |
| "prioritize my tasks" | PRIORITIZE | priorityAgent |
| "reschedule X to 3pm" | RESCHEDULE | schedulerAgent |
| "what should I focus on" | FOCUS | priorityAgent |
| "add task: ..." | CRUD | direct tool call via runAgenticLoop() |
| anything else | GENERAL | direct Claude response |

## File Location
`backend/src/agents/orchestrator.js`

## Pattern
```
user message
    → orchestrator classifies intent (one LLM call to llmClient.complete())
    → routes to sub-agent or handles directly
    → sub-agent calls runAgenticLoop() — never re-implements the tool loop
    → sub-agent returns structured result
    → orchestrator formats final response
    → streams back to user via SSE
```

## Rule
- Orchestrator never does domain logic itself. It only routes and formats.
- Orchestrator uses `llmClient.complete()` for the classification call (no tools needed, no streaming).
- Sub-agents always use `llmClient.runAgenticLoop()` for execution — never `complete()` or `stream()` directly.
