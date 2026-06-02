# Hook: Pre-Commit Check
> Claude Code should run these checks before committing any code.

## Checks

1. **LLM rule**: no direct SDK imports outside llmClient.js
```bash
   grep -r "from '@anthropic-ai/sdk'" backend/src --include="*.js" | grep -v "llmClient.js"
```
If any results: STOP and fix before committing.

2. **Tool executor rule**: toolExecutor.run() not called directly outside llmClient
```bash
   grep -r "toolExecutor" backend/src --include="*.js" | grep -v "llmClient.js" | grep -v "taskMcpServer.js"
```
If any results: route through `llmClient.executeTool()` instead.

3. **'use client' check**: any Next.js component using useState/useEffect must have `'use client'`
```bash
   grep -rL "'use client'" frontend/src/components --include="*.jsx"
```
Review results manually.

4. **TASKS.md**: mark the relevant task `[x]` before committing.

5. **CLAUDE.md**: update "Current Day" if a day is complete.

6. **Both servers running?** Before testing, confirm:
   - Main backend: `npm run dev` (port 3001)
   - MCP server: `npm run dev:mcp` (port 3002)