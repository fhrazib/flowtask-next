/**
 * longTerm.js — DB-Persisted User Preferences
 * =============================================
 * Agentic Concept #6: Long-term Memory
 *
 * WHAT THIS IS:
 * User preferences that survive server restarts and new sessions.
 * Stored in the `user_memories` table (UserMemory model in Prisma).
 *
 * SCHEMA (already exists from Day 1):
 *   UserMemory { userId, key, value }
 *   Unique constraint: (userId, key) — one value per key per user
 *
 * WHAT WE STORE:
 *   work_hours_start  "09:00"
 *   work_hours_end    "18:00"
 *   focus_time        "morning"
 *   preferred_areas   "Work,Personal,Health"
 *   timezone          "Asia/Kuala_Lumpur"
 *   display_name      "Razib"
 *
 * HOW IT PLUGS INTO THE LLM:
 *   loadMemoryAsSystemContext(userId) returns a formatted string.
 *   This string gets injected into the system prompt so Claude
 *   knows the user's preferences on every single call.
 *
 * JAVA ANALOGY: This is your UserPreferencesRepository + @Service layer.
 * The `key/value` schema is like a flexible properties table — avoids
 * schema migrations every time you add a new preference type.
 */

import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

// ─── Known preference keys ────────────────────────────────────────────────────
// Centralised so callers don't use magic strings.
export const MEMORY_KEYS = {
    WORK_START:      'work_hours_start',
    WORK_END:        'work_hours_end',
    FOCUS_TIME:      'focus_time',        // 'morning' | 'afternoon' | 'evening'
    PREFERRED_AREAS: 'preferred_areas',   // comma-separated area names
    TIMEZONE:        'timezone',
    DISPLAY_NAME:    'display_name',
};

// ─── Read ─────────────────────────────────────────────────────────────────────

/**
 * Load ALL memory entries for a user as a plain object.
 * Returns {} if no memories exist yet.
 *
 * @returns {Promise<Record<string, string>>}  e.g. { work_hours_start: "09:00", ... }
 */
export async function loadMemory(userId) {
    const rows = await prisma.userMemory.findMany({ where: { userId } });
    return Object.fromEntries(rows.map(r => [r.key, r.value]));
}

/**
 * Load a single memory value for a user.
 * Returns null if not set.
 */
export async function getMemoryValue(userId, key) {
    const row = await prisma.userMemory.findUnique({
        where: { userId_key: { userId, key } },
    });
    return row?.value ?? null;
}

/**
 * Format all user memories as a system prompt context block.
 *
 * This is the KEY function — it converts raw DB rows into natural language
 * that gets injected into the system prompt so Claude "knows" the user.
 *
 * Example output:
 * ─────────────────────────────────────────
 * ## User Context
 * - Name: Razib
 * - Work hours: 09:00 – 18:00
 * - Focus time preference: morning
 * - Preferred work areas: Work, Personal, Health
 * - Timezone: Asia/Kuala_Lumpur
 * ─────────────────────────────────────────
 *
 * Returns empty string if user has no memories yet (graceful degradation).
 */
export async function loadMemoryAsSystemContext(userId) {
    const mem = await loadMemory(userId);
    if (Object.keys(mem).length === 0) return '';

    const lines = ['## User Context'];

    if (mem[MEMORY_KEYS.DISPLAY_NAME])
        lines.push(`- Name: ${mem[MEMORY_KEYS.DISPLAY_NAME]}`);

    if (mem[MEMORY_KEYS.WORK_START] && mem[MEMORY_KEYS.WORK_END])
        lines.push(`- Work hours: ${mem[MEMORY_KEYS.WORK_START]} – ${mem[MEMORY_KEYS.WORK_END]}`);

    if (mem[MEMORY_KEYS.FOCUS_TIME])
        lines.push(`- Focus time preference: ${mem[MEMORY_KEYS.FOCUS_TIME]}`);

    if (mem[MEMORY_KEYS.PREFERRED_AREAS])
        lines.push(`- Preferred work areas: ${mem[MEMORY_KEYS.PREFERRED_AREAS]}`);

    if (mem[MEMORY_KEYS.TIMEZONE])
        lines.push(`- Timezone: ${mem[MEMORY_KEYS.TIMEZONE]}`);

    return lines.join('\n');
}

// ─── Write ────────────────────────────────────────────────────────────────────

/**
 * Save or update a single memory key for a user.
 * Uses Prisma upsert — insert if missing, update if exists.
 * The @@unique([userId, key]) constraint makes this safe.
 */
export async function saveMemory(userId, key, value) {
    await prisma.userMemory.upsert({
        where:  { userId_key: { userId, key } },
        update: { value },
        create: { userId, key, value },
    });
    console.log(`[longTerm] saved userId=${userId} key=${key}`);
}

/**
 * Save multiple memory keys at once.
 * @param {string} userId
 * @param {Record<string, string>} keyValueMap  e.g. { work_hours_start: '09:00', ... }
 */
export async function saveMemoryBulk(userId, keyValueMap) {
    const ops = Object.entries(keyValueMap).map(([key, value]) =>
        prisma.userMemory.upsert({
            where:  { userId_key: { userId, key } },
            update: { value },
            create: { userId, key, value },
        })
    );
    await prisma.$transaction(ops);
    console.log(`[longTerm] bulk saved userId=${userId} keys=${Object.keys(keyValueMap).join(',')}`);
}

/**
 * Delete a specific memory key for a user.
 */
export async function deleteMemory(userId, key) {
    await prisma.userMemory.deleteMany({ where: { userId, key } });
    console.log(`[longTerm] deleted userId=${userId} key=${key}`);
}

/**
 * Seed default preferences for a new user.
 * Called on first login/registration.
 * Skips keys that already exist (safe to call multiple times).
 */
export async function seedDefaultMemory(userId, displayName) {
    const defaults = {
        [MEMORY_KEYS.DISPLAY_NAME]:  displayName,
        [MEMORY_KEYS.WORK_START]:    '09:00',
        [MEMORY_KEYS.WORK_END]:      '18:00',
        [MEMORY_KEYS.FOCUS_TIME]:    'morning',
        [MEMORY_KEYS.TIMEZONE]:      'Asia/Kuala_Lumpur',
    };

    for (const [key, value] of Object.entries(defaults)) {
        // Only insert if not already set — don't overwrite user customisations
        await prisma.userMemory.upsert({
            where:  { userId_key: { userId, key } },
            update: {},       // intentionally empty — don't overwrite
            create: { userId, key, value },
        });
    }
    console.log(`[longTerm] seeded defaults for userId=${userId}`);
}