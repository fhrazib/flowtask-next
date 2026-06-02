/**
 * taskMcpServer.js — Custom MCP Server
 * ======================================
 * Agentic Concept #2: MCP (Model Context Protocol)
 *
 * This file turns our task tools into a PROTOCOL-COMPLIANT SERVER.
 * Any MCP-compatible client (Claude, Claude Desktop, another agent)
 * can connect to this server and use our tools — without knowing
 * anything about our Express app or DB internals.
 *
 * WHY MCP INSTEAD OF INLINE TOOLS?
 * ─────────────────────────────────
 * Day 2 (inline): Tools were defined AND executed inside llmClient.js.
 *   - Tightly coupled: only our own app could use these tools
 *   - No standard protocol: custom wiring per tool
 *
 * Day 3 (MCP): Tools are exposed via a standard protocol on port 3002.
 *   - Any MCP client can discover and call our tools via tools/list + tools/call
 *   - llmClient.js becomes a thin client — it just forwards to MCP
 *   - Claude Desktop could connect directly to this server (no code changes)
 *   - Future: expose this as a public MCP server for other developers
 *
 * MCP REQUEST/RESPONSE FLOW:
 * ──────────────────────────
 *   Claude decides to call create_task
 *     → llmClient sends POST /mcp with { method: 'tools/call', params: { name: 'create_task', arguments: {...} } }
 *       → MCP server receives request
 *         → withHooks wrapper fires preHook (validate + log)
 *           → toolExecutor.run() hits the DB
 *             → withHooks fires postHook (audit log)
 *               → result returned to llmClient
 *                 → llmClient sends tool_result back to Claude
 *
 * ANALOGY (for Java devs):
 * ─────────────────────────
 * tools/list  ≈ HTTP OPTIONS or Spring's actuator /mappings endpoint
 * tools/call  ≈ POST to a REST endpoint
 * MCP server  ≈ a Spring @RestController but for AI agents
 */

import express from 'express';
import { TASK_TOOLS } from '../tools/taskTools.js';
import { run } from '../tools/toolExecutor.js';
import { withHooks } from '../tools/toolHooks.js';

const app = express();
app.use(express.json());

const MCP_PORT = process.env.MCP_PORT || 3002;

// ─── Pre-wrap all tool handlers with hooks at startup ─────────────────────────
// This is the key step. We build a map of toolName → wrapped handler ONCE.
// Every incoming tools/call request uses this map — hooks are always guaranteed.
//
// Think of this like registering Spring @Aspect pointcuts at application startup.
// After this point, there is NO way to call a tool without going through hooks.
const toolHandlers = {};
for (const tool of TASK_TOOLS) {
    toolHandlers[tool.name] = withHooks(
        tool.name,
        // The actual executor: delegates to toolExecutor.run()
        // We bind tool.name so each handler knows its own name
        (args) => run(tool.name, args)
    );
}

console.log(`[MCP] Registered ${Object.keys(toolHandlers).length} tools with hooks:`);
Object.keys(toolHandlers).forEach(name => console.log(`  ✓ ${name}`));

// ─── POST /mcp — single entry point for all MCP requests ─────────────────────
//
// MCP uses a JSON-RPC style envelope:
//   { method: 'tools/list', params: {} }
//   { method: 'tools/call', params: { name: 'create_task', arguments: { title: '...' } } }
//
// We handle both methods here in one endpoint. Simple and explicit.
app.post('/mcp', async (req, res) => {
    const { method, params = {} } = req.body;

    console.log(`\n[MCP] Incoming request: ${method}`);

    // ── tools/list ──────────────────────────────────────────────────────────
    // Claude calls this first to discover what tools are available.
    // We return our TASK_TOOLS definitions exactly as-is.
    // Analogy: HTTP OPTIONS request — "what can you do?"
    if (method === 'tools/list') {
        return res.json({
            tools: TASK_TOOLS.map(tool => ({
                name: tool.name,
                description: tool.description,
                inputSchema: tool.input_schema, // MCP uses inputSchema (not input_schema)
            })),
        });
    }

    // ── tools/call ──────────────────────────────────────────────────────────
    // Claude calls this to actually execute a tool.
    // params.name = which tool, params.arguments = the tool's input
    if (method === 'tools/call') {
        const { name, arguments: args = {} } = params;

        // Check the tool exists
        if (!toolHandlers[name]) {
            return res.status(400).json({
                error: { code: 'TOOL_NOT_FOUND', message: `No tool registered: ${name}` },
            });
        }

        try {
            // This calls the withHooks-wrapped handler:
            //   preHook → toolExecutor.run(name, args) → postHook
            const result = await toolHandlers[name](args);

            return res.json({ result });

        } catch (err) {
            // Errors here are either:
            //   1. Validation failures thrown by preHook (e.g. "title cannot be empty")
            //   2. DB errors thrown by toolExecutor
            // Both are caught here and returned as structured errors — not 500s.
            console.error(`[MCP] Tool execution error (${name}):`, err.message);
            return res.status(400).json({
                error: { code: 'TOOL_EXECUTION_ERROR', message: err.message },
            });
        }
    }

    // ── Unknown method ───────────────────────────────────────────────────────
    return res.status(400).json({
        error: { code: 'UNKNOWN_METHOD', message: `Unknown MCP method: ${method}` },
    });
});

// ─── Health check ─────────────────────────────────────────────────────────────
// Useful to verify the MCP server is running before connecting llmClient to it.
// Hit GET /health to confirm: should return { status: 'ok', tools: 5 }
app.get('/health', (req, res) => {
    res.json({
        status: 'ok',
        server: 'FlowTask MCP Server',
        tools: Object.keys(toolHandlers).length,
        toolNames: Object.keys(toolHandlers),
    });
});

// ─── Start the server ─────────────────────────────────────────────────────────
app.listen(MCP_PORT, () => {
    console.log(`\n[MCP] FlowTask MCP Server running on port ${MCP_PORT}`);
    console.log(`[MCP] Health check: http://localhost:${MCP_PORT}/health`);
    console.log(`[MCP] Endpoint:     http://localhost:${MCP_PORT}/mcp\n`);
});

export default app;