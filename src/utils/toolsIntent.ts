/**
 * Client side of the tools chat. Local first: toolsPlanCore understands the
 * message in the browser. Only a message it cannot read goes to the AI.
 */
import {
  checkPlan, createChatState, resolveLocal, sanitizePlan,
  type ChatState, type FileInfo, type IntentResult, type LocalStatus, type ToolPlan,
} from '../server/toolsPlanCore';

export {
  checkPlan, guessIntent, sanitizePlan, isPdfFile, isImageFile, normaliseText, pagesFromText, describePlan,
  extractPageRequest, applyPages, normalisePages, parsePages, formatPages, resolveLocal, createChatState, commitTurn, setPlan,
  listTools, getTool, registerTool, readCommand, defaultArgs, groupsToPages,
} from '../server/toolsPlanCore';
export type { ChatCommand, ToolId, PdfToImageArgs, ImagesToPdfArgs, CompressPdfArgs, ProtectPdfArgs, UnlockPdfArgs, EditPdfArgs, AnyToolPlan, ToolPlan, IntentResult, FileInfo, ChatState, LocalStatus, ToolDefinition } from '../server/toolsPlanCore';

/* ---------------- client-side stats (debug view) ---------------- */
export const clientStats = { total: 0, local: 0, clarification: 0, gemini: 0, geminiFailures: 0, reused: 0, toolUsage: {} as Record<string, number> };
export const isToolsDebug = () => {
  try { return /[?&]debug=1\b/.test(window.location.search) || window.localStorage.getItem('toolsDebug') === '1'; } catch { return false; }
};

export interface Understood { result: IntentResult; status: LocalStatus | 'GEMINI'; handledBy: 'LOCAL ENGINE' | 'GEMINI'; reason: string }

/** Unresolved messages already sent to the server this session -> answer (no repeat Gemini calls). */
const askedOnce = new Map<string, Understood>();

/**
 * Local-first understanding. The website's own engine answers almost everything;
 * the server (and AI behind it) is contacted ONLY when the local engine says
 * UNRESOLVED, i.e. a genuinely complicated message it could not read.
 */
export async function understand(text: string, files: FileInfo[], state: ChatState): Promise<Understood> {
  clientStats.total++;
  const local = resolveLocal(text, files, state);
  const count = (r: IntentResult) => { if (r.kind === 'plan') clientStats.toolUsage[r.plan.tool] = (clientStats.toolUsage[r.plan.tool] || 0) + 1; };
  if (local.status !== 'UNRESOLVED') {
    if (local.status === 'RESOLVED') clientStats.local++; else clientStats.clarification++;
    count(local.result);
    return { result: local.result, status: local.status, handledBy: 'LOCAL ENGINE', reason: local.reason };
  }
  const context = state.plan ? sanitizePlan(state.plan, files) : null;
  const key = JSON.stringify([text.toLowerCase().trim(), files.map(f => [f.type, f.pages]), context]);
  const seen = askedOnce.get(key);
  if (seen) { clientStats.reused++; return seen; }
  const out = await askServer(text, files, state, context);
  if (out.handledBy === 'GEMINI') clientStats.gemini++; else clientStats.clarification++;
  count(out.result);
  askedOnce.set(key, out);
  if (askedOnce.size > 200) askedOnce.delete(askedOnce.keys().next().value as string);
  return out;
}

async function askServer(text: string, files: FileInfo[], state: ChatState, context: ToolPlan | null): Promise<Understood> {
  const local = resolveLocal(text, files, state);
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 18_000);
    const res = await fetch('/api/tools/intent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: text, files, context: context || undefined, unresolved: true,
        previousPlans: state.previousPlans.slice(-5), history: state.instructions.slice(-6),
      }),
      signal: ctrl.signal,
    }).finally(() => clearTimeout(timer));
    const data = await res.json().catch(() => null);
    if (!data?.success || !data.action) {
      clientStats.geminiFailures++;
      return { result: local.result, status: 'UNRESOLVED', handledBy: 'LOCAL ENGINE', reason: 'gemini_unavailable' };
    }
    const handledBy = data.source === 'ai' ? 'GEMINI' : 'LOCAL ENGINE';
    const { tool, args, note } = data.action;
    if (tool === 'reply') return { result: { kind: 'reply', source: handledBy === 'GEMINI' ? 'ai' : 'rules', message: String(args?.message || ''), offerButtons: handledBy !== 'GEMINI' }, status: handledBy === 'GEMINI' ? 'GEMINI' : 'UNRESOLVED', handledBy, reason: 'server_reply' };
    const checked = checkPlan({ tool, args } as ToolPlan, files);
    const result: IntentResult = checked.kind === 'plan' ? { ...checked, source: 'ai', note: typeof note === 'string' ? note : undefined } : checked;
    return { result, status: 'GEMINI', handledBy, reason: 'server_plan' };
  } catch {
    clientStats.geminiFailures++;
    return { result: local.result, status: 'UNRESOLVED', handledBy: 'LOCAL ENGINE', reason: 'network_error' };
  }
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
