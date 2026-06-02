# Command: Add Tool
> Use when asked to add a new Claude tool (function call) to this project.

## Usage
```
/add-tool <tool_name> <description>
```
Example: `/add-tool snooze_task "delay a task by N minutes"`

## Steps
1. Add the tool definition to `backend/src/tools/taskTools.js` in Anthropic format:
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
2. Add the handler function in the same file: `export async function handleToolName(input, prisma)`
3. Register it in the tool router in `backend/src/api/chat.js`
4. Pre/post hooks in `toolHooks.js` apply automatically — no changes needed there
