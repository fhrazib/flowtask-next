# Hook: Pre-Commit Check
> Claude Code should run these checks before committing any code.

## Checks
1. **LLM rule**: grep for direct SDK imports outside llmClient.js
   ```bash
   grep -r "from '@anthropic-ai/sdk'" backend/src --include="*.js" | grep -v "llmClient.js"
   ```
   If any results: STOP and fix before committing.

2. **'use client' check**: any Next.js component using useState/useEffect must have `'use client'`
   ```bash
   grep -rL "'use client'" frontend/src/components --include="*.jsx"
   ```
   Review results manually.

3. **TASKS.md**: mark the relevant task `[x]` before committing.

4. **CLAUDE.md**: update "Current Day" if a day is complete.
