Good call — this becomes your reference document for the entire project. Let me write it properly.Create `README.md` in your project root:

```markdown
# FlowTask

An AI-powered time-block task manager built as a 7-day learning sprint to implement
every major Agentic AI concept from Anthropic's course.

**Primary purpose:** Solidify hands-on understanding of agentic systems.  
**Secondary purpose:** Seed project for future micro-SaaS development.

---

## Tech Stack

| Layer     | Choice                  | Reason                                          |
|-----------|-------------------------|-------------------------------------------------|
| Backend   | Node.js + Express       | Anthropic SDK is JS-first, less friction for AI |
| Frontend  | Next.js 15 App Router   | Production micro-SaaS standard                  |
| Database  | PostgreSQL + pgvector   | Tasks AND vector embeddings in one DB           |
| ORM       | Prisma                  | Schema-first migrations                         |
| LLM       | `llmClient.js`          | Provider-agnostic: Anthropic → OpenAI → Gemini  |
| Streaming | SSE                     | Simpler than WebSocket, works everywhere        |
| State     | Zustand                 | Lightweight frontend state                      |

---

## Critical Architecture Rule

**Never call the Anthropic SDK directly in business logic.**  
Always go through `backend/src/llm/llmClient.js`.  
Switch provider via `.env`: `LLM_PROVIDER=anthropic|openai|gemini`

---

## Running Locally

```bash
# 1. Start PostgreSQL with pgvector
docker run -d \
  --name postgres16-flowtask \
  -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_USER=postgres \
  -e POSTGRES_DB=flowtask \
  -p 5433:5432 \
  pgvector/pgvector:0.8.2-pg16

# 2. Backend
cd backend
cp .env.example .env   # fill in ANTHROPIC_API_KEY and VOYAGE_API_KEY
npm install
npx prisma migrate deploy
npm run dev            # http://localhost:3001

# 3. Frontend
cd frontend
npm install
npm run dev            # http://localhost:3000
```

---

## All 12 Agentic AI Concepts Implemented

### Concept 1 — Tool Use / Function Calling
**File:** `backend/src/tools/taskTools.js`

Claude does not manipulate the database directly. Instead, it calls named tools
(`create_task`, `update_task`, `delete_task`, `get_tasks`, `reschedule_task`) and
the backend executes them. This is the fundamental pattern of agentic systems —
the LLM decides WHAT to do, the host application decides HOW to do it safely.

The tool definitions are JSON schemas that Claude reads to understand what
parameters each tool accepts. This is analogous to an API contract.

```
User: "Add deep work at 9am"
  → Claude calls create_task({ title, startTime, priority })
    → toolExecutor.js executes the DB write
      → Claude confirms to user
```

---

### Concept 2 — MCP (Model Context Protocol)
**File:** `backend/src/mcp/taskMcpServer.js`

MCP is a standardised protocol for exposing tools to AI models — think of it as
HTTP but specifically designed for AI tool use. Instead of custom tool definitions
per model, MCP defines a universal `tools/list` + `tools/call` contract.

`tools/list` is analogous to HTTP OPTIONS — it tells the client what operations
are available. `tools/call` is the execution request.

The custom MCP server exposes the same task tools over the MCP protocol, making
them consumable by any MCP-compatible client (Claude Code, other AI agents, etc.).

```
MCP Client → tools/list  → MCP Server returns available tools
MCP Client → tools/call  → MCP Server executes + returns result
```

---

### Concept 3 — Streaming (SSE)
**Files:** `backend/src/api/chat.js`, `frontend/src/components/ChatPanel/ChatPanel.jsx`

Server-Sent Events stream Claude's response word-by-word to the browser.
SSE is one-directional (server → client), which is all streaming responses need.
WebSockets are bidirectional and unnecessarily complex for this use case.

Each SSE event is a JSON object with a `type` field:
`chunk` (text token), `tool_start`, `tool_result`, `tasks_updated`, `done`, `error`.

```
Express res.write(`data: ${JSON.stringify(event)}\n\n`)
  → browser ReadableStream reader
    → decode → parse → React state update
      → word-by-word render
```

---

### Concept 4 — Multi-Agent Orchestration
**Files:** `backend/src/agents/orchestrator.js`, `schedulerAgent.js`, `priorityAgent.js`

The orchestrator-worker pattern: one LLM call classifies intent, then routes to
specialist agents. Simple CRUD bypasses agents entirely (cost optimisation).
Scheduling and priority agents run in parallel via `Promise.all()` when both
are needed — a key production pattern.

```
User message
  → isObviouslySimple()? → yes → runAgenticLoop() directly (1 LLM call)
  → no → classifier LLM call → intent: scheduling | priority | both | simple
    → scheduling → schedulerAgent
    → priority   → priorityAgent
    → both       → Promise.all([schedulerAgent, priorityAgent])  ← parallel
    → synthesisAgent assembles final response
```

LLM call count: 1 (obvious CRUD) → 2 (simple) → 3 (single agent) → 4 (both agents)

---

### Concept 5 — Short-term Memory
**File:** `backend/src/memory/shortTerm.js`

Conversation history is a server-side in-memory Map keyed by `sessionId`.
The frontend sends `sessionId` (a UUID generated on mount) with every request.
The server loads history, appends the new message, runs the agentic loop,
then saves the complete updated history back.

This is analogous to Spring's `HttpSession` — the full message array including
`tool_use` and `tool_result` blocks must be passed on every API call. Claude
has no implicit memory; conversation continuity is 100% the application's job.

```
Frontend: sessionId = crypto.randomUUID() (once on mount, stable per tab)
  → POST /api/chat { message, sessionId }
    → server: getHistory(sessionId)     ← load
    → server: appendMessage(sessionId)  ← add user turn
    → runAgenticLoop(history)           ← full history every call
    → server: setHistory(sessionId, finalHistory)  ← save with tool turns
```

---

### Concept 6 — Long-term Memory
**File:** `backend/src/memory/longTerm.js`

User preferences persisted in the `user_memories` table as key-value pairs.
Survives server restarts and new sessions. Loaded on every request and injected
into the system prompt so Claude always knows the user's name, work hours,
focus preference, and timezone.

Key-value schema (`userId`, `key`, `value`) avoids schema migrations every
time a new preference type is added — a flexible pattern for preference storage.

```
DB: user_memories { userId, key, value }
  Keys: display_name, work_hours_start, work_hours_end, focus_time, timezone

loadMemoryAsSystemContext(userId)
  → "## User Context\n- Name: Razib\n- Work hours: 09:00 – 18:00\n..."
    → injected into system prompt on every /api/chat call
```

---

### Concept 7 — Prompt Caching
**File:** `backend/src/llm/promptCache.js`

Anthropic's prompt caching marks stable system prompt blocks with
`cache_control: { type: "ephemeral" }`. On subsequent requests with the same
content, Anthropic reads from cache instead of reprocessing — reducing cost
and latency on the input token side.

The cache only affects cost and speed, never correctness. Cache expiry does
not cause wrong answers — the full content is always present in the prompt.

```
System prompt structure (3 blocks):
  Block 1: base instructions        { cache_control: ephemeral }
  Block 2: user context             { cache_control: ephemeral }
  Block 3: current task list        { cache_control: ephemeral }

First call:  cache_creation_input_tokens > 0  (cache written)
Later calls: cache_read_input_tokens > 0      (cache hit, cheaper)
```

---

### Concept 8 — RAG (Retrieval-Augmented Generation)
**Files:** `backend/src/rag/taskEmbeddings.js`, pgvector in PostgreSQL

When a task is marked DONE, it is embedded via Voyage AI (`voyage-3.5`, 1024
dimensions) and stored in the `task_embeddings` table as a `vector(1024)` column.
On planning requests, the user's message is embedded and a cosine similarity
search (`<=>` operator) finds the 5 most similar completed tasks. This history
is injected into the synthesis prompt so Claude can say "based on your history,
deep work usually takes 90 minutes."

```
WRITE: task marked DONE → embedTask() fire-and-forget
  → Voyage AI API → float[1024]
    → INSERT INTO task_embeddings (taskId, embedding::vector)

READ: user types /plan → searchSimilarTasks(query, userId)
  → Voyage AI API → queryVector
    → SELECT ... ORDER BY embedding <=> queryVector LIMIT 5
      → formatRagContext() → injected into synthesis prompt
```

Prisma does not support `vector(1024)` natively — uses `Unsupported()` type
and `prisma.$executeRaw` / `prisma.$queryRaw` to bypass the ORM for vector ops.

---

### Concept 9 — Skills
**Files:** `backend/src/skills/planMyDay.js`, `backend/src/skills/focusMode.js`

A Skill is a callable function that accepts live user context and returns a
dynamically assembled prompt string. The difference from a hardcoded string:
skills can make decisions based on parameters — work hours, current time,
focus preference — producing a prompt tailored to THIS user at THIS moment.

`planMyDay` — assembles a scheduling prompt that respects work hours and
schedules deep work during the user's preferred focus time.

`focusMode` — checks the current hour against the user's focus preference
and returns a prompt asking Claude to surface the single most important task
right now, in a structured `🎯 / ⏱ / 💡` format.

Skills are wired into slash commands via `slashRegistry.js` — when a command's
`prompt` field is a function, it is called with `userPrefs` at resolution time.

```
/plan typed → resolveSlashCommand('/plan', userPrefs)
  → typeof prompt === 'function' → planMyDay(userPrefs)
    → returns assembled prompt string with work hours + focus preference
      → Claude receives personalised instruction, not a generic string
```

---

### Concept 10 — Hooks
**File:** `backend/src/tools/toolHooks.js`

Pre and post hooks wrap every tool call via a `withHooks()` decorator.
Pre-hook runs before execution (logging, validation — throws to block).
Post-hook runs after execution (audit log, side effects).

This is the middleware pattern applied to tool calls — the same idea as
Spring's `@Around` AOP advice or Express middleware, but for LLM tool use.

```
withHooks(toolName, toolFn)
  → preHook(toolName, args)   ← throws to block execution
    → toolFn(args)            ← actual tool logic
      → postHook(toolName, result)  ← audit log
        → return result
```

---

### Concept 11 — Slash Commands
**File:** `backend/src/slash/slashRegistry.js`

Slash commands map short user inputs (`/plan`, `/focus`, `/summarize`,
`/reschedule`) to full prompt instructions sent to Claude. The frontend
shows an autocomplete dropdown when the user types `/`.

The registry pattern (one centralised file, `resolveSlashCommand()` function)
keeps `chat.js` clean — it just calls the resolver and uses the result.
Commands can have static string prompts or skill-backed function prompts.

```
User types /plan → frontend autocomplete shows options
  → sends { message: "/plan" } to POST /api/chat
    → resolveSlashCommand("/plan", userPrefs)
      → returns { trigger: "/plan", prompt: planMyDay(userPrefs) }
        → Claude receives the full assembled prompt
```

---

### Concept 12 — Agentic Dev Loop
**File:** `backend/src/agents/devLoopAgent.js`

The human-in-the-loop autonomous task cycle: agent reads `TASKS.md`, picks the
next `[ ]` item, generates an implementation plan via LLM, pauses and sends an
`awaiting_manual_verify` SSE event to the frontend, waits for human
approval or rejection, then on approval marks the task `[x]` and commits
`TASKS.md` to Git via `child_process`.

This is the same core pattern behind Claude Code, Devin, and every AI coding
agent — propose → verify → execute. The human-in-the-loop step is not optional
in production agentic systems; it is the safety boundary.

```
POST /api/dev-loop
  → readPendingTasks() → parse TASKS.md for [ ] items
    → pick first pending task
      → LLM call: generate implementation plan (no tools, prose only)
        → pendingTasks.set(taskId, { plan, taskText })
          → SSE: awaiting_manual_verify { taskId, taskText, plan }

User clicks Approve in UI
  → POST /api/dev-loop/approve { taskId }
    → markTask(taskId, 'x')    ← TASKS.md updated
      → git add TASKS.md
        → git commit -m "chore: mark TASK-XXX complete"
          → pendingTasks.delete(taskId)

User clicks Skip in UI
  → POST /api/dev-loop/reject { taskId }
    → markTask(taskId, '~')    ← marked skipped, not deleted
```

---

## Project Structure

```
flowtask/
├── backend/src/
│   ├── agents/
│   │   ├── orchestrator.js      # Concept 4: intent classifier + agent router
│   │   ├── schedulerAgent.js    # Concept 4: time-blocking specialist
│   │   ├── priorityAgent.js     # Concept 4: priority ranking specialist
│   │   └── devLoopAgent.js      # Concept 12: agentic dev loop
│   ├── llm/
│   │   ├── llmClient.js         # THE abstraction layer — never bypass this
│   │   └── promptCache.js       # Concept 7: cache_control block builder
│   ├── tools/
│   │   ├── taskTools.js         # Concept 1: tool definitions (JSON schema)
│   │   ├── toolExecutor.js      # Concept 1: tool execution + RAG write path
│   │   └── toolHooks.js         # Concept 10: pre/post hook decorator
│   ├── mcp/
│   │   └── taskMcpServer.js     # Concept 2: MCP protocol server
│   ├── memory/
│   │   ├── shortTerm.js         # Concept 5: session-scoped history Map
│   │   └── longTerm.js          # Concept 6: DB-persisted user preferences
│   ├── rag/
│   │   └── taskEmbeddings.js    # Concept 8: embed + vector search
│   ├── skills/
│   │   ├── planMyDay.js         # Concept 9: dynamic planning prompt
│   │   └── focusMode.js         # Concept 9: dynamic focus prompt
│   ├── slash/
│   │   └── slashRegistry.js     # Concept 11: slash command registry
│   └── api/
│       └── chat.js              # SSE endpoint + dev-loop endpoints
├── frontend/src/components/
│   └── ChatPanel/
│       └── ChatPanel.jsx        # SSE consumer + ApprovalPanel UI
├── TASKS.md                     # Concept 12: machine-readable task checklist
└── CLAUDE.md                    # Project memory for Claude Code
```

---

## Key Learnings

- **Conversation history is manual** — the full message array including `tool_use`
  and `tool_result` blocks must be passed on every API call. Claude has no implicit
  memory between calls.
- **Prompt cache affects cost, never correctness** — cache expiry does not cause
  wrong answers; the full content is always in the prompt.
- **`toISOString()` returns UTC** — use `getFullYear()` + `getMonth()` + `getDate()`
  for local date strings to avoid off-by-one errors in non-UTC timezones.
- **`preHook` should throw, not return `{ allowed: false }`** — clean error
  propagation through the agentic loop.
- **Fire-and-forget for embeddings** — `embedTask().catch()` without `await`
  gives instant user response while background enrichment happens asynchronously.
- **MCP `tools/list` is analogous to HTTP OPTIONS** — fixed protocol keywords,
  flexible values within those fields.
- **Skills are functions, not strings** — the upgrade from hardcoded prompt
  strings to callable functions that accept context is the entire point of the
  Skills pattern.
```

---

Save this as `README.md` in your project root, then confirm. After that we do the final step — updating `CLAUDE.md` — and then the Day 7 summary.