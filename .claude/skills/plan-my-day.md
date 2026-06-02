# Skill: Plan My Day
> This skill tells Claude Code how the "plan my day" feature works in this project.
> When implementing or modifying this feature, follow this spec.

## What It Does
When user types `/plan` in the chat panel, the app:
1. Fetches all TODO tasks for today from the DB
2. Fetches user preferences from long-term memory (work hours, focus time)
3. Retrieves similar past days from pgvector (RAG)
4. Sends everything to Claude with the `planMyDay` skill prompt
5. Claude returns a time-blocked schedule
6. Tool calls (`create_task`, `reschedule_task`) execute the plan

## Runtime Implementation
`backend/src/skills/planMyDay.js` — builds the prompt and calls `llmClient.complete()`

## Prompt Template Location
The actual system prompt for this skill lives inside `planMyDay.js` as a template string.

## Tools Used By This Skill
- `get_tasks` — fetch today's tasks
- `create_task` — create new time blocks
- `reschedule_task` — move existing tasks

## How to Add/Modify
1. Edit the prompt template in `backend/src/skills/planMyDay.js`
2. The slash command `/plan` is registered in `backend/src/slash/slashRegistry.js`
3. Frontend trigger is in `frontend/src/components/ChatPanel/ChatPanel.jsx`
