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

## THE Most Important Rule
**NEVER** call `@anthropic-ai/sdk` or `openai` directly in any file except `backend/src/llm/llmClient.js`.
Every LLM call goes through `llmClient.complete()` or `llmClient.stream()`.

## Next.js Conventions
- `frontend/src/app/page.jsx` = Server Component (no hooks, can be async)
- Any component with state/hooks needs `'use client'` at the top
- API calls from frontend go to `/api/*` which proxies to Express on port 3001

## File Naming Conventions
- Backend: camelCase `.js` files, ES modules (`import/export`)
- Frontend: PascalCase `.jsx` for components, camelCase for hooks/store
- All backend files use `import` not `require`

## Current Day: 1
Update this line as you progress.

## Concepts Progress
See TASKS.md for the full checklist.
