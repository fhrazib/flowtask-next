/**
 * taskTools.js — Claude Tool Definitions
 * ========================================
 * Agentic Concept #1: TOOL USE / FUNCTION CALLING
 *
 * These are the "function signatures" Claude sees. They tell Claude:
 *   - what tools exist
 *   - what parameters each tool accepts
 *   - what each tool does (description drives Claude's decisions)
 *
 * IMPORTANT: These are DEFINITIONS only — no logic here.
 * Actual execution lives in toolExecutor.js
 *
 * Format: Anthropic tool schema (auto-converted to OpenAI format in llmClient.js)
 */

export const TASK_TOOLS = [
  {
    name: 'create_task',
    description: `Create a new task in the user's schedule.
      Use this when the user wants to add, schedule, or create a task.
      Always extract: title (required), and optionally startTime, endTime, priority, description.
      For times, convert natural language like "at 2pm" to ISO 8601.
      Default priority is MEDIUM if not specified.`,
    input_schema: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          description: 'Short, clear title for the task. Max 60 chars.',
        },
        description: {
          type: 'string',
          description: 'Optional longer description or notes.',
        },
        startTime: {
          type: 'string',
          description: 'ISO 8601 datetime, e.g. "2025-01-15T14:00:00". Use today\'s date if user says "at 2pm".',
        },
        endTime: {
          type: 'string',
          description: 'ISO 8601 datetime. If user gives duration (e.g. "for 1 hour"), compute from startTime.',
        },
        durationMin: {
          type: 'number',
          description: 'Duration in minutes. Derive from startTime/endTime if both given.',
        },
        priority: {
          type: 'string',
          enum: ['LOW', 'MEDIUM', 'HIGH', 'URGENT'],
          description: 'Task priority. Default: MEDIUM.',
        },
        areaName: {
          type: 'string',
          description: 'Area/category name like "Work", "Personal", "Learning". Optional.',
        },
      },
      required: ['title'],
    },
  },

  {
    name: 'get_tasks',
    description: `Retrieve tasks for a given date range or all tasks.
      Use when user asks to see, list, or summarize their tasks.
      Returns tasks sorted by startTime.`,
    input_schema: {
      type: 'object',
      properties: {
        date: {
          type: 'string',
          description: 'ISO date string (YYYY-MM-DD). Fetches tasks for this specific day. Defaults to today.',
        },
        status: {
          type: 'string',
          enum: ['TODO', 'IN_PROGRESS', 'DONE', 'CANCELLED', 'ALL'],
          description: 'Filter by status. Default: ALL.',
        },
      },
      required: [],
    },
  },

  {
    name: 'update_task',
    description: `Update an existing task's properties.
      Use when user wants to change a task title, time, priority, status, or description.
      Requires the task ID. If user refers to a task by name, first call get_tasks to find the ID.`,
    input_schema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'The task ID (cuid) to update.',
        },
        title: { type: 'string' },
        description: { type: 'string' },
        status: {
          type: 'string',
          enum: ['TODO', 'IN_PROGRESS', 'DONE', 'CANCELLED'],
        },
        priority: {
          type: 'string',
          enum: ['LOW', 'MEDIUM', 'HIGH', 'URGENT'],
        },
        startTime: {
          type: 'string',
          description: 'ISO 8601 datetime.',
        },
        endTime: {
          type: 'string',
          description: 'ISO 8601 datetime.',
        },
        durationMin: { type: 'number' },
      },
      required: ['id'],
    },
  },

  {
    name: 'delete_task',
    description: `Permanently delete a task.
      Use only when user explicitly says "delete", "remove", or "cancel permanently".
      For soft cancel, prefer update_task with status CANCELLED.
      Requires task ID — call get_tasks first if you only have the name.`,
    input_schema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'The task ID to delete.',
        },
      },
      required: ['id'],
    },
  },

  {
    name: 'reschedule_task',
    description: `Move a task to a new time slot. Shortcut for time-only updates.
      Use when user says "move", "reschedule", "push back", "earlier", etc.
      More semantic than update_task — prefer this for time changes.`,
    input_schema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'The task ID to reschedule.',
        },
        newStartTime: {
          type: 'string',
          description: 'New start time in ISO 8601.',
        },
        newEndTime: {
          type: 'string',
          description: 'New end time in ISO 8601. Optional — preserves original duration if omitted.',
        },
      },
      required: ['id', 'newStartTime'],
    },
  },
];

export default TASK_TOOLS;