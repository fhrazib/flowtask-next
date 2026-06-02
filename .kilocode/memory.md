# FlowTask — Kilocode Memory
> This file is read by Kilocode at the start of every session.
> Keep it updated as you complete each day.

## Project
FlowTask — AI-powered task manager. Primary purpose: learn all Agentic AI concepts.

## Repo Layout
```
flowtask/
├── backend/          ← Express + Node.js (port 3001)
│   ├── src/llm/llmClient.js   ← ALL LLM calls go here
│   ├── src/api/               ← REST routes
│   ├── src/agents/            ← orchestrator, scheduler, priority
│   ├── src/tools/             ← tool definitions + hooks
│   ├── src/mcp/               ← MCP server
│   ├── src/memory/            ← short + long term
│   ├── src/rag/               ← pgvector embeddings
│   ├── src/skills/            ← planMyDay, focusMode
│   └── src/slash/             ← slash command registry
└── frontend/         ← Next.js 15 App Router (port 3000)
    └── src/
        ├── app/               ← page.jsx (server) + DashboardClient.jsx (client)
        ├── components/        ← Timeline, ChatPanel, TaskCard, Settings
        └── store/             ← Zustand taskStore.js
```

## Current Day: 1

## Completed Concepts
(none yet — update as you go)

## Active Files This Session
(Kilocode will populate this)

## Key Constraints
- NEVER call Anthropic/OpenAI SDK outside `backend/src/llm/llmClient.js`
- All Next.js interactive components need `'use client'`
- SSE only (no WebSockets)
- Switch LLM via `LLM_PROVIDER=anthropic|openai` in backend `.env`
