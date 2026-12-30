/**
 * Client side of the AI tools helper: calls /api/tools/intent and, when the AI
 * is down / not configured / rate-limited, guesses the tool from file types and
 * simple keywords so the user is never stuck.
 */
import {
  checkPlan, guessIntent, sanitizePlan,
  type FileInfo, type IntentResult, type ToolPlan,
} from '../server/toolsPlanCore';

export {
  checkPlan, guessIntent, sanitizePlan, isPdfFile, isImageFile, normaliseText, pagesFromText,
  extractPageRequest, applyPages, normalisePages, parsePages, formatPages,
} from '../server/toolsPlanCore';
export type { ToolId, PdfToImageArgs, ImagesToPdfArgs, ToolPlan, IntentResult, FileInfo } from '../server/toolsPlanCore';

export async function askIntent(text: string, files: FileInfo[], previous?: ToolPlan | null, history: string[] = []): Promise<IntentResult> {
  // Always send a clean, complete copy of the current settings so the AI (and
  // the server's merge) never works from a stale or partial plan.
  const context = previous ? sanitizePlan(previous, files) : null;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 18_000);
    const res = await fetch('/api/tools/intent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: text, files, context: context || undefined, history: history.slice(-6) }),
      signal: ctrl.signal,
    }).finally(() => clearTimeout(timer));
    const data = await res.json().catch(() => null);
    if (!data?.success || !data.action) return guessIntent(text, files, context);
    const { tool, args, note } = data.action;
    if (tool === 'reply') return { kind: 'reply', source: 'ai', message: String(args?.message || '') };
    if (tool === 'pdf_to_image' || tool === 'images_to_pdf') {
      // Server already merged + validated; double-check against the real files.
      const checked = checkPlan({ tool, args } as ToolPlan, files);
      return checked.kind === 'plan' ? { ...checked, source: 'ai', note: typeof note === 'string' ? note : undefined } : checked;
    }
    return guessIntent(text, files, context);
  } catch {
    return guessIntent(text, files, context);
  }
}

export function describePlan(plan: ToolPlan): string[] {
  if (plan.tool === 'pdf_to_image') {
    const a = plan.args;
    return ['PDF to Image', a.format === 'png' ? 'PNG' : 'JPG', a.quality === 'high' ? 'High' : 'Normal', a.pages === 'all' ? 'All pages' : `Page ${a.pages}`];
  }
  const a = plan.args;
  return ['Images to PDF', a.pageSize === 'a4' ? 'A4' : 'Same as image', a.order === 'reverse' ? 'Reverse order' : a.order === 'by_name' ? 'By name' : 'Same order'];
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
