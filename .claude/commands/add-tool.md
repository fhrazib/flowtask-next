# Command: Add Tool
> Use when asked to add a new Claude tool (function call) to this project.

## Usage
```
/add-tool <tool_name> <description>
```
Example: `/add-tool snooze_task "delay a task by N minutes"`

## Steps

1. Add the tool **definition** to `backend/src/tools/taskTools.js`:
```javascript
{
  name: 'tool_name',
  description: 'What this tool does',
  input_schema: {
    type: 'object',
    properties: {
      id: { type: 'string', description: 'Task ID' },
    },
    required: ['id'],
  },
}
```

2. Add the **handler** to `backend/src/tools/toolExecutor.js`:
    - Add a case in the `run()` switch statement
    - Implement the handler function below (follows existing pattern)

3. Add **validation rules** to `backend/src/tools/toolHooks.js` if needed:
    - Add an `if (toolName === 'tool_name')` block in the `preHook` validate section
    - Hooks apply automatically via `withHooks()` — no other registration needed

4. The MCP server (`taskMcpServer.js`) picks up new tools **automatically** at startup —
   it reads from the `TASK_TOOLS` array, so no changes needed there.

5. Add a checklist item in `TASKS.md`.

## What You Do NOT Need To Do
- Do NOT register the tool in `chat.js` — it uses `TASK_TOOLS` array directly
- Do NOT manually call pre/post hooks — `withHooks()` wraps all tools automatically
- Do NOT restart anything except the MCP server (`npm run dev:mcp`)