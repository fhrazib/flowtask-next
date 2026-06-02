# FlowTask — Project Memory

## What This Project Is
AI-powered task manager. **PRIMARY PURPOSE**: learn every Agentic AI concept.
Secondary: seed project for future micro-SaaS.

## Stack
- Backend: Node.js + Express (port 3001)
- Frontend: Next.js 15 App Router (port 3000)
- DB: PostgreSQL + pgvector (Docker)
- ORM: Prisma
- State: Zustand
- LLM: Abstracted via `llmClient.js`

## Critical Rule
**NEVER** call Anthropic SDK outside `backend/src/llm/llmClient.js`

## Next.js Patterns (important)
- `page.jsx` = Server Component (data fetching, no hooks)
- `DashboardClient.jsx` = Client Component (`'use client'`, hooks/state)
- All interactive components need `'use client'` directive
- API proxy: Next.js rewrites `/api/*` → Express `localhost:3001/api/*`

## Concepts Checklist
- [ ] Tool Use              → `tools/taskTools.js`        (Day 2)
- [ ] MCP Server            → `mcp/taskMcpServer.js`      (Day 3)
- [ ] Streaming SSE         → `api/chat.js` + ChatPanel   (Day 2)
- [ ] Multi-Agent           → `agents/orchestrator.js`    (Day 4)
- [ ] Short-term Memory     → `memory/shortTerm.js`       (Day 5)
- [ ] Long-term Memory      → `memory/longTerm.js`        (Day 5)
- [ ] Prompt Caching        → `llm/promptCache.js`        (Day 5)
- [ ] RAG                   → `rag/taskEmbeddings.js`     (Day 6)
- [ ] Skills                → `skills/planMyDay.js`       (Day 7)
- [ ] Hooks                 → `tools/toolHooks.js`        (Day 3)
- [ ] Slash Commands        → `slash/slashRegistry.js`    (Day 3)
- [ ] Agentic Dev Loop      → `agents/devLoopAgent.js`    (Day 7)

## Current Status
**Day 1** — Foundation complete ✅

## DO NOT
- Call Anthropic SDK outside llmClient.js
- Use WebSockets (SSE only)
- Add Kanban/calendar views before Day 7
- Start devLoopAgent before Day 6
