# Skill: Focus Mode
> Tells Claude Code how the focus mode feature works.

## What It Does
When user types `/focus` in the chat panel:
1. Asks user how long they want to focus (e.g. 90 minutes)
2. Finds the highest priority TODO task
3. Blocks out the time, mutes all other tasks visually
4. Sets a timer in the UI

## Runtime Implementation
`backend/src/skills/focusMode.js`

## Prompt Behavior
The skill prompt instructs Claude to:
- Pick ONE task (highest priority or user-specified)
- Create a single time block for the requested duration
- Respond with encouragement, not a list

## Tools Used
- `get_tasks` — find highest priority task
- `create_task` or `reschedule_task` — block the time
