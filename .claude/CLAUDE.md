# FlowTask — Claude Code Instructions
> Read this before writing any code in this project.

## What This Project Is
AI-powered task manager. **Primary goal**: implement every Agentic AI concept from Anthropic's course.
This is a learning project — include ALL concepts even if over-engineered.

## Stack
- Backend: Node.js + Express (port 3001) — `backend/`
- Frontend: Next.js 15 App Router (port 3000) — `frontend/`
- DB: PostgreSQL + pgvector via Docker
- ORM: Prisma (`backend/prisma/schema.prisma`)
- LLM: Abstracted via `backend/src/llm/llmClient.js`
- MCP Server: Express on port 3002 — `backend/src/mcp/taskMcpServer.js`

## THE Most Important Rule
**NEVER** call `@anthropic-ai/sdk` or `openai` directly in any file except `backend/src/llm/llmClient.js`.
Every LLM call goes through `llmClient.complete()`, `llmClient.stream()`, or `llmClient.runAgenticLoop()`.

## MCP Rule (Day 3+)
Tool execution routes through the MCP server when `USE_MCP=true` in `.env`.
- MCP server runs separately: `npm run dev:mcp` (port 3002)
- `llmClient.executeTool()` is the single entry point — it checks USE_MCP and routes accordingly
- Never call `toolExecutor.run()` directly from outside llmClient

## Agentic Loop Rule (Day 3+)
The agentic loop lives in `llmClient.runAgenticLoop()`.
Never re-implement the tool-call loop in route handlers or agents — always call runAgenticLoop().

## Next.js Conventions
- `frontend/src/app/page.jsx` = Server Component (no hooks, can be async)
- Any component with state/hooks needs `'use client'` at the top
- API calls from frontend go to `/api/*` which proxies to Express on port 3001

## File Naming Conventions
- Backend: camelCase `.js` files, ES modules (`import/export`)
- Frontend: PascalCase `.jsx` for components, camelCase for hooks/store
- All backend files use `import` not `require`

## Current Day: 3
Update this line as you progress through the 7-day sprint.

## What Has Been Built
- Day 1: Folder structure, Prisma schema, Express server, llmClient abstraction, Next.js frontend, Timeline UI
- Day 2: Tool definitions (taskTools.js), toolExecutor.js, SSE streaming, agentic loop in chat.js, ChatPanel UI
- Day 3: MCP server (port 3002), withHooks wrapper (automatic pre/post hooks), slashRegistry.js, runAgenticLoop() centralised in llmClient, ChatPanel slash command UI

## Concepts Progress
- [x] Tool Use
- [x] MCP Server
- [x] Streaming SSE
- [ ] Multi-agent Orchestration (Day 4)
- [ ] Short-term Memory (Day 5)
- [ ] Long-term Memory (Day 5)
- [ ] Prompt Caching (Day 5)
- [ ] RAG (Day 6)
- [ ] Skills (Day 7)
- [ ] Hooks — automatic via withHooks() wrapper ✓ (Day 3)
- [x] Slash Commands
- [ ] Agentic Dev Loop (Day 7)