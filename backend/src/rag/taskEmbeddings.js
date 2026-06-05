
/**
 * taskEmbeddings.js — RAG: Embed + Search Completed Tasks
 * =========================================================
 * Agentic Concept #8: RAG (Retrieval-Augmented Generation)

 * WHAT IS RAG IN ONE SENTENCE:
 * ─────────────────────────────
 * Before asking Claude a question, search your own data for relevant context,
 * then inject that context into the prompt so Claude's answer is grounded in
 * YOUR history — not just its training data.
 *
 * WRITE PATH (embed on task completion):
 *   Task marked DONE → embedTask(task)
 *   → Voyage AI embeddings API → float[1024] vector
 *   → stored in task_embeddings.embedding (pgvector column)
 *
 * READ PATH (search before /plan):
 *   User types "/plan" → searchSimilarTasks(queryText, userId)
 *   → queryText → Voyage AI → float[1024] vector
 *   → pgvector cosine similarity search (<=> operator)
 *   → top 5 similar completed tasks returned
 *   → injected into Claude prompt as historical context
 *
 * WHY VOYAGE AI NOT ANTHROPIC?
 * ─────────────────────────────
 * Anthropic does not offer its own embedding model.
 * Voyage AI is Anthropic's official recommended embeddings partner.
 * voyage-3.5 outputs 1024-dimensional vectors.
 *
 * WHY prisma.$executeRaw FOR WRITES?
 * ────────────────────────────────────
 * Prisma marks vector(1024) as Unsupported() in schema.
 * Prisma-generated methods refuse to handle Unsupported columns.
 * $executeRaw bypasses Prisma and sends SQL directly to Postgres.
 * Postgres understands vector(1024) because pgvector is installed.
 *
 * THE <=> OPERATOR:
 * ──────────────────
 * pgvector adds this operator to PostgreSQL.
 * It computes cosine distance between two vectors.
 * ORDER BY embedding <=> queryVector LIMIT 5
 * = "find the 5 stored vectors closest in meaning to my query"
 *
 */

import { PrismaClient } from '@prisma/client';
import { VoyageAIClient } from 'voyageai';

const prisma = new PrismaClient();
const vo = new VoyageAIClient({ apiKey: process.env.VOYAGE_API_KEY });

const EMBEDDING_MODEL = 'voyage-3.5';

// ─── embedTask ────────────────────────────────────────────────────────────────
/**
 * Generate and store an embedding for a completed task.
 * Call this when a task status changes to DONE.
 *
 * @param {Object} task - Prisma Task object (include area relation when querying)
 */
export async function embedTask(task) {
    try {
        const textToEmbed = buildTaskText(task);
        console.log(`[rag] Embedding task: "${task.title}"`);

        const vector = await generateEmbedding(textToEmbed);

        // Raw SQL because Prisma won't touch Unsupported("vector(1024)") columns
        await prisma.$executeRaw`
      INSERT INTO task_embeddings ("id", "taskId", "embedding", "createdAt")
      VALUES (
        gen_random_uuid()::text,
        ${task.id},
        ${formatVectorForPg(vector)}::vector,
        NOW()
      )
      ON CONFLICT ("taskId")
      DO UPDATE SET
        "embedding" = ${formatVectorForPg(vector)}::vector;
    `;

        console.log(`[rag] Stored embedding for "${task.title}" — ${vector.length} dims`);
        return true;
    } catch (err) {
        // RAG errors must NEVER break task completion
        // This is a non-critical enhancement — degrade gracefully
        console.error(`[rag] embedTask failed for "${task.title}":`, err.message);
        return false;
    }
}

// ─── searchSimilarTasks ───────────────────────────────────────────────────────
/**
 * Find completed tasks semantically similar to a query string.
 * Called by orchestrator before planning responses.
 *
 * @param {string} queryText  - User's message or intent
 * @param {string} userId     - Filter to this user's tasks only
 * @param {number} limit      - Number of results (default 5)
 * @returns {Array}           - Similar completed tasks with distance scores
 */
export async function searchSimilarTasks(queryText, userId, limit = 5) {
    try {
        console.log(`[rag] Searching: "${queryText.substring(0, 60)}..."`);

        const queryVector = await generateEmbedding(queryText);
        const formattedVector = formatVectorForPg(queryVector);

        // <=> is pgvector's cosine distance operator
        // Lower distance = more similar meaning
        const results = await prisma.$queryRaw`
      SELECT
        t.id,
        t.title,
        t.description,
        t."durationMin",
        t."completedAt",
        t.priority,
        a.name AS "areaName",
        (te.embedding <=> ${formattedVector}::vector) AS distance
      FROM task_embeddings te
      JOIN tasks t ON t.id = te."taskId"
      LEFT JOIN areas a ON a.id = t."areaId"
      WHERE t."userId"   = ${userId}
        AND t.status     = 'DONE'
        AND te.embedding IS NOT NULL
      ORDER BY te.embedding <=> ${formattedVector}::vector
      LIMIT ${limit};
    `;

        console.log(`[rag] Found ${results.length} similar tasks`);
        return results;
    } catch (err) {
        console.error('[rag] searchSimilarTasks failed:', err.message);
        return []; // Safe fallback — orchestrator handles empty array
    }
}

// ─── formatRagContext ─────────────────────────────────────────────────────────
/**
 * Format similar tasks into a prompt-ready string.
 * Called by orchestrator to inject RAG context into Claude's prompt.
 *
 * @param {Array} similarTasks - Results from searchSimilarTasks()
 * @returns {string}
 */
export function formatRagContext(similarTasks) {
    if (!similarTasks?.length) return '';

    const lines = similarTasks.map(t => {
        const duration = t.durationMin ? `${t.durationMin}min` : 'duration unknown';
        const area     = t.areaName    ?? 'no area';
        const date     = t.completedAt
            ? new Date(t.completedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
            : 'unknown date';
        return `- "${t.title}" (${area}, ${duration}, completed ${date})`;
    });

    return `## Your task history (similar to current request):\n${lines.join('\n')}\n\nUse these to suggest realistic durations based on the user's actual patterns.`;
}

// ─── generateEmbedding ────────────────────────────────────────────────────────
// Converts text to a 1024-dimensional float array via Voyage AI
async function generateEmbedding(text) {
    const response = await vo.embed({
        input: [text],
        model: EMBEDDING_MODEL,
    });
    return response.data[0].embedding;
}

// ─── buildTaskText ────────────────────────────────────────────────────────────
// More context in the embedded text = better semantic matching
function buildTaskText(task) {
    const parts = [task.title];
    if (task.description) parts.push(task.description);
    if (task.area?.name)  parts.push(`Area: ${task.area.name}`);
    if (task.durationMin) parts.push(`Duration: ${task.durationMin} minutes`);
    if (task.priority)    parts.push(`Priority: ${task.priority}`);
    return parts.join('. ');
}

// ─── formatVectorForPg ────────────────────────────────────────────────────────
// pgvector expects '[0.1,0.2,...]' string format
function formatVectorForPg(vector) {
    return `[${vector.join(',')}]`;
}
