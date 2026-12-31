/**
 * Client side of the tools chat. Fully local: toolsPlanCore understands the
 * message in the browser, nothing is sent to any AI.
 */
import {
  createChatState, resolveLocal,
  type ChatState, type FileInfo, type IntentResult, type LocalStatus, type ToolPlan,
} from '../server/toolsPlanCore';

export {
  checkPlan, guessIntent, sanitizePlan, isPdfFile, isImageFile, normaliseText, pagesFromText, describePlan,
  extractPageRequest, applyPages, normalisePages, parsePages, formatPages, resolveLocal, createChatState, commitTurn, setPlan,
  listTools, getTool, registerTool, readCommand,
} from '../server/toolsPlanCore';
export type { ChatCommand, ToolId, PdfToImageArgs, ImagesToPdfArgs, ToolPlan, IntentResult, FileInfo, ChatState, LocalStatus, ToolDefinition } from '../server/toolsPlanCore';

/* ---------------- client-side stats (debug view) ---------------- */
export const clientStats = { total: 0, local: 0, clarification: 0, gemini: 0, geminiFailures: 0, reused: 0, toolUsage: {} as Record<string, number> };
export const isToolsDebug = () => {
  try { return /[?&]debug=1\b/.test(window.location.search) || window.localStorage.getItem('toolsDebug') === '1'; } catch { return false; }
};

export interface Understood { result: IntentResult; status: LocalStatus | 'GEMINI'; handledBy: 'LOCAL ENGINE' | 'GEMINI'; reason: string }

/**
 * 100% local understanding: the website's own engine reads every message.
 * No AI / network call is ever made from the chat.
 */
export async function understand(text: string, files: FileInfo[], state: ChatState): Promise<Understood> {
  clientStats.total++;
  const local = resolveLocal(text, files, state);
  if (local.status === 'RESOLVED') clientStats.local++; else clientStats.clarification++;
  if (local.result.kind === 'plan') clientStats.toolUsage[local.result.plan.tool] = (clientStats.toolUsage[local.result.plan.tool] || 0) + 1;
  return { result: local.result, status: local.status, handledBy: 'LOCAL ENGINE', reason: local.reason };
}

/** Back-compat: previous-plan based call (local first, server only if unresolved). */
export async function askIntent(text: string, files: FileInfo[], previous?: ToolPlan | null, history: string[] = []): Promise<IntentResult> {
  const state: ChatState = { ...createChatState(), plan: previous || null, instructions: history };
  return (await understand(text, files, state)).result;
}

export async function fetchServerStats(): Promise<any> {
  try { const r = await fetch('/api/tools/stats'); return (await r.json())?.stats || null; } catch { return null; }
}
export function formatStats(server: any): string {
  const c = clientStats;
  const rate = c.total ? Math.round(((c.local + c.clarification) / c.total) * 100) : 100;
  const lines = ['📊 Tools engine stats (this tab)', `Messages: ${c.total}`, `Local: ${c.local}`, `Clarifications: ${c.clarification}`, `Gemini calls: ${c.gemini}`, `Gemini failures: ${c.geminiFailures}`, `Local rate: ${rate}%`,
    `Tools: ${Object.entries(c.toolUsage).map(([k, v]) => `${k} ${v}`).join(', ') || '-'}`];
  if (server) lines.push('', '🖥️ Server', `Messages: ${server.totalMessages}`, `Local: ${server.local}`, `Clarifications: ${server.clarification}`, `Gemini calls: ${server.geminiCalls}`, `Gemini failures: ${server.geminiFailures}`, `Local rate: ${server.localResolutionRate}%`);
  return lines.join('\n');
}


export interface AiTestResult { success: boolean; model?: string; ms?: number; status?: number; code?: string; detail?: string; reply?: string }

/** Runs the server's raw Gemini health check (typed "ai-test" in the chat). */
export async function runAiTest(): Promise<AiTestResult> {
  try {
    const res = await fetch('/api/tools/ai-test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const data = await res.json().catch(() => null);
    if (!data) return { success: false, code: 'BAD_RESPONSE', detail: `Server answered ${res.status} without JSON (old build deployed?).` };
    return data;
  } catch (e: any) {
    return { success: false, code: 'NETWORK', detail: String(e?.message || e) };
  }
}

export function formatAiTest(r: AiTestResult): string {
  const head = r.success ? '✅ AI test passed' : '❌ AI test failed';
  const lines = [head, `Model: ${r.model || 'unknown'}`];
  if (r.ms !== undefined) lines.push(`Time: ${r.ms} ms`);
  if (r.status !== undefined) lines.push(`HTTP status: ${r.status}`);
  if (r.success) lines.push(`Reply: ${r.reply || '(empty)'}`);
  else lines.push(`Error: ${r.code || 'unknown'}`, `Detail: ${r.detail || '-'}`);
  return lines.join('\n');
}
