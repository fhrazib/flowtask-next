/**
 * llmClient.js — THE LLM Abstraction Layer
 * ==========================================
 * RULE: ALL LLM calls go through here. Never import SDKs directly in business logic.
 * Switch provider: LLM_PROVIDER=anthropic|openai in .env
 *
 * Agentic concepts wired here:
 *  [1] Tool Use       — unified tool interface across providers
 *  [3] Streaming      — unified SSE streaming interface
 *  [7] Prompt Caching — cache_control (Anthropic only, ignored on others)
 *
 * CHANGES from Day 1:
 *  - Fixed: MODELS and DEFAULT_MAX_TOKENS declaration order (bug fix)
 *  - Added: rawContent returned from stream() — needed for agentic loop
 *    (Claude's full response including tool_use blocks must be fed back
 *     as assistant message when continuing the loop)
 */

import Anthropic from '@anthropic-ai/sdk';
import 'dotenv/config';
import OpenAI from 'openai';

const PROVIDER = process.env.LLM_PROVIDER || 'anthropic';

// Model: override via LLM_MODEL env var
// Anthropic: claude-opus-4-5 | claude-sonnet-4-20250514 | claude-haiku-4-5-20251001
// OpenAI:    gpt-4o | gpt-4o-mini
const MODELS = {
  anthropic: process.env.LLM_MODEL || 'claude-haiku-4-5-20251001',
  openai: process.env.LLM_MODEL || 'gpt-4o',
};

const DEFAULT_MAX_TOKENS = parseInt(process.env.LLM_MAX_TOKENS || '4096');

// ─── Lazy singletons ─────────────────────────────────────────────────────────
let _anthropic = null;
let _openai = null;
const getAnthropic = () => (_anthropic ??= new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY }));
const getOpenAI    = () => (_openai    ??= new OpenAI({ apiKey: process.env.OPENAI_API_KEY }));

// ─── complete() — single response ────────────────────────────────────────────
export async function complete({ messages, system, tools = [], maxTokens = DEFAULT_MAX_TOKENS, cache = false }) {
  console.log(`[llmClient] complete | provider=${PROVIDER} tools=${tools.length}`);
  if (PROVIDER === 'openai') return _completeOpenAI({ messages, system, tools, maxTokens });
  return _completeAnthropic({ messages, system, tools, maxTokens, cache });
}

// ─── stream() — SSE streaming ────────────────────────────────────────────────
export async function stream({ messages, system, tools = [], maxTokens = DEFAULT_MAX_TOKENS, cache = false, onChunk, onToolUse }) {
  console.log(`[llmClient] stream | provider=${PROVIDER} tools=${tools.length}`);
  if (PROVIDER === 'openai') return _streamOpenAI({ messages, system, tools, maxTokens, onChunk, onToolUse });
  return _streamAnthropic({ messages, system, tools, maxTokens, cache, onChunk, onToolUse });
}

// ─── Anthropic ────────────────────────────────────────────────────────────────
async function _completeAnthropic({ messages, system, tools, maxTokens, cache }) {
  const client = getAnthropic();

  // Concept #7: Prompt Caching — marks system prompt as cacheable
  // Saves tokens on repeated calls with same system prompt (Day 5 activates this)
  const systemBlock = cache
    ? [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }]
    : system;

  const res = await client.messages.create({
    model: MODELS.anthropic,
    max_tokens: maxTokens,
    system: systemBlock,
    messages,
    ...(tools.length > 0 && { tools }),
  });

  return _normalizeAnthropic(res);
}

async function _streamAnthropic({ messages, system, tools, maxTokens, cache, onChunk, onToolUse }) {
  const client = getAnthropic();
  const systemBlock = cache
    ? [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }]
    : system;

  const s = client.messages.stream({
    model: MODELS.anthropic,
    max_tokens: maxTokens,
    system: systemBlock,
    messages,
    ...(tools.length > 0 && { tools }),
  });

  let fullText = '';
  for await (const event of s) {
    if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
      fullText += event.delta.text;
      onChunk?.(event.delta.text);
    }
  }

  const final = await s.finalMessage();

  const toolCalls = final.content
    .filter(b => b.type === 'tool_use')
    .map(b => ({ name: b.name, input: b.input, id: b.id }));

  toolCalls.forEach(tc => onToolUse?.(tc));

  return {
    text: fullText,
    toolCalls,
    // rawContent is CRITICAL for the agentic loop:
    // When Claude calls a tool, we must feed back the FULL content array
    // (including tool_use blocks) as the assistant message — not just the text.
    // Without this, Claude loses context of what tool it called.
    rawContent: final.content,
    stopReason: final.stop_reason,
    usage: final.usage,
  };
}

// ─── OpenAI ───────────────────────────────────────────────────────────────────
async function _completeOpenAI({ messages, system, tools, maxTokens }) {
  const client = getOpenAI();
  const res = await client.chat.completions.create({
    model: MODELS.openai,
    max_tokens: maxTokens,
    messages: [{ role: 'system', content: system }, ...messages],
    ...(tools.length > 0 && { tools: tools.map(_toOpenAITool) }),
  });
  return _normalizeOpenAI(res);
}

async function _streamOpenAI({ messages, system, tools, maxTokens, onChunk }) {
  const client = getOpenAI();
  const s = await client.chat.completions.create({
    model: MODELS.openai,
    max_tokens: maxTokens,
    messages: [{ role: 'system', content: system }, ...messages],
    ...(tools.length > 0 && { tools: tools.map(_toOpenAITool) }),
    stream: true,
  });

  let fullText = '';
  for await (const chunk of s) {
    const text = chunk.choices[0]?.delta?.content || '';
    fullText += text;
    if (text) onChunk?.(text);
  }
  return { text: fullText, toolCalls: [], rawContent: fullText, stopReason: 'end_turn', usage: null };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
function _normalizeAnthropic(res) {
  const text = res.content.find(b => b.type === 'text')?.text || '';
  const toolCalls = res.content
    .filter(b => b.type === 'tool_use')
    .map(b => ({ name: b.name, input: b.input, id: b.id }));
  return { text, toolCalls, rawContent: res.content, stopReason: res.stop_reason, usage: res.usage };
}

function _normalizeOpenAI(res) {
  const choice = res.choices[0];
  const toolCalls = (choice.message.tool_calls || []).map(tc => ({
    name: tc.function.name,
    input: JSON.parse(tc.function.arguments),
    id: tc.id,
  }));
  return { text: choice.message.content || '', toolCalls, rawContent: choice.message, stopReason: 'end_turn', usage: res.usage };
}

// Anthropic tool format → OpenAI function format
function _toOpenAITool(tool) {
  return {
    type: 'function',
    function: { name: tool.name, description: tool.description, parameters: tool.input_schema },
  };
}

export default { complete, stream };