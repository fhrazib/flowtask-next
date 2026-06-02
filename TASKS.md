# TASKS.md — FlowTask Dev Checklist
> Machine-readable. Used by devLoopAgent.js on Day 7.

## Day 1 — Foundation
- [x] D1-01: Repo structure
- [x] D1-02: docker-compose.yml
- [x] D1-03: Prisma schema
- [x] D1-04: Express server + health check
- [x] D1-05: llmClient.js abstraction
- [x] D1-06: Next.js frontend scaffold
- [x] D1-07: Timeline UI (hardcoded seed data)

## Day 2 — Tool Use + Streaming
- [ ] D2-01: taskTools.js — 5 tool definitions
- [ ] D2-02: POST /api/chat — SSE streaming endpoint
- [ ] D2-03: ChatPanel — live streaming UI
- [ ] D2-04: Claude CRUDs tasks via conversation

## Day 3 — MCP + Hooks + Slash Commands
- [ ] D3-01: taskMcpServer.js — custom MCP server
- [ ] D3-02: Connect Claude to MCP server
- [ ] D3-03: toolHooks.js — pre/post hooks
- [ ] D3-04: slashRegistry.js — /plan /summarize
- [ ] D3-05: Git MCP added

## Day 4 — Multi-Agent Orchestration
- [ ] D4-01: orchestrator.js
- [ ] D4-02: schedulerAgent.js
- [ ] D4-03: priorityAgent.js

## Day 5 — Memory + Prompt Caching
- [ ] D5-01: shortTerm.js
- [ ] D5-02: longTerm.js
- [ ] D5-03: promptCache.js

## Day 6 — RAG
- [ ] D6-01: taskEmbeddings.js
- [ ] D6-02: Vector search on /plan
- [ ] D6-03: Duration suggestions from history

## Day 7 — Skills + Dev Loop + Deploy
- [ ] D7-01: planMyDay.js skill
- [ ] D7-02: focusMode.js skill
- [ ] D7-03: devLoopAgent.js
- [ ] D7-04: Deploy
- [ ] D7-05: Final CLAUDE.md update
