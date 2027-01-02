/**
 * Client helper for the independent /ilovepdf command powered by iLoveAPI.
 * Zero dependency on India Cyber Cafe's local browser tools.
 */

import { fetchPublicToolsConfig, setCachedToolsConfig } from './toolsConfig';
import { auth as firebaseAuth } from '../firebase';

export interface IlovePlanResponse {
  group: 'pdf' | 'img';
  tool: string;
  label: string;
  params: Record<string, unknown>;
  fileIds: string[];
  error?: string;
}

export interface IloveOutputFile {
  name: string;
  mime: string;
  size: number;
  blob: Blob;
}

export interface IloveRunResult {
  tool: string;
  group: 'pdf' | 'img';
  label: string;
  downloadName: string;
  downloadMime: string;
  isZip: boolean;
  zipBlob?: Blob;
  message?: string;
  outputs: IloveOutputFile[];
}

export interface IloveFileMetaInput {
  id: string;
  name: string;
  type: string;
  size: number;
  origin: 'upload' | 'output';
}

export function parseIloveSlashCommand(raw: string): { isIlove: boolean; prompt: string } {
  const trimmed = String(raw || '').trim();
  const m = trimmed.match(/^\/ilovepdf(?:\s+([\s\S]*))?$/i);
  if (!m) return { isIlove: false, prompt: '' };
  return { isIlove: true, prompt: (m[1] || '').trim() };
}

export function base64ToBlob(b64: string, mime: string): Blob {
  const binary = atob(b64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime || 'application/octet-stream' });
}

export async function planIloveCommand(
  prompt: string,
  files: IloveFileMetaInput[],
  activeIds: string[],
  signal?: AbortSignal,
): Promise<{ ok: true; plan: IlovePlanResponse } | { ok: false; error: string }> {
  const cfg = await fetchPublicToolsConfig(true);
  if (!cfg.ilovepdfEnabled) {
    return { ok: false, error: 'iLovePDF API is turned OFF by admin. Local tools are working normally.' };
  }
  const res = await fetch('/api/ilovepdf/plan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt, files, activeIds }),
    signal,
  });
  const data = await res.json().catch(() => ({}));
  if (data?.code === 'ILOVEPDF_DISABLED') setCachedToolsConfig({ ilovepdfEnabled: false });
  if (data?.code === 'GEMINI_DISABLED') setCachedToolsConfig({ geminiEnabled: false });
  if (!res.ok || !data?.success || !data?.plan) {
    return {
      ok: false,
      error: String(data?.error || 'Could not understand that /ilovepdf command.'),
    };
  }
  return { ok: true, plan: data.plan as IlovePlanResponse };
}

export async function runIloveCommand(
  plan: IlovePlanResponse,
  files: File[],
  signal?: AbortSignal,
): Promise<{ ok: true; result: IloveRunResult } | { ok: false; error: string }> {
  const cfg = await fetchPublicToolsConfig(true);
  if (!cfg.ilovepdfEnabled) {
    return { ok: false, error: 'iLovePDF API is turned OFF by admin. Local tools are working normally.' };
  }
  const form = new FormData();
  form.append('plan', JSON.stringify({ tool: plan.tool, params: plan.params }));
  for (const f of files) {
    form.append('files', f, f.name);
  }
  const res = await fetch('/api/ilovepdf/run', {
    method: 'POST',
    body: form,
    signal,
  });
  const data = await res.json().catch(() => ({}));
  if (data?.code === 'ILOVEPDF_DISABLED') setCachedToolsConfig({ ilovepdfEnabled: false });
  if (!res.ok || !data?.success) {
    return {
      ok: false,
      error: String(data?.error || 'iLoveAPI could not process that request.'),
    };
  }
  const outputs: IloveOutputFile[] = (Array.isArray(data.outputs) ? data.outputs : []).map((o: any) => ({
    name: String(o?.name || 'output'),
    mime: String(o?.mime || 'application/octet-stream'),
    size: Number(o?.size) || 0,
    blob: base64ToBlob(String(o?.base64 || ''), String(o?.mime || 'application/octet-stream')),
  }));
  const zipBlob = data.isZip && typeof data.zipBase64 === 'string' && data.zipBase64.length > 0
    ? base64ToBlob(data.zipBase64, 'application/zip')
    : undefined;
  return {
    ok: true,
    result: {
      tool: String(data.tool || plan.tool),
      group: data.group === 'img' ? 'img' : 'pdf',
      label: String(data.label || plan.label || 'iLoveAPI'),
      downloadName: String(data.downloadName || 'ilovepdf-output'),
      downloadMime: String(data.downloadMime || 'application/octet-stream'),
      isZip: Boolean(data.isZip),
      zipBlob,
      message: typeof data.message === 'string' && data.message.trim() ? data.message.trim() : undefined,
      outputs,
    },
  };
}

export interface IloveGroupProbe {
  ok: boolean;
  ms?: number;
  status?: number;
  server?: string;
  remainingCredits?: number;
  code?: string;
  error?: string;
}

export interface IloveTestResult {
  success: boolean;
  ms?: number;
  code?: string;
  error?: string;
  config?: {
    publicKeySet: boolean;
    secretKeySet: boolean;
    geminiKeySet: boolean;
    region: string;
    toolsCount: number;
  };
  pdf?: IloveGroupProbe;
  img?: IloveGroupProbe;
  gemini?: {
    ok: boolean;
    ms?: number;
    model?: string;
    parsed?: { g: string; t: string; p?: Record<string, unknown>; f?: string[]; e?: string } | null;
    code?: string;
    error?: string;
  };
}

export async function runIloveTest(): Promise<IloveTestResult> {
  const idToken = await firebaseAuth.currentUser?.getIdToken().catch(() => null);
  if (!idToken) {
    return { success: false, code: 'ADMIN_ONLY', error: 'Only admin can run ilovepdf-test.' };
  }
  const cfg = await fetchPublicToolsConfig(true);
  if (!cfg.ilovepdfEnabled && !cfg.geminiEnabled) {
    return { success: false, code: 'APIS_DISABLED', error: 'Both iLovePDF and Gemini APIs are turned OFF by admin.' };
  }
  try {
    const res = await fetch('/api/ilovepdf/test', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: '{}',
    });
    if (res.status === 401 || res.status === 403) {
      return { success: false, code: 'ADMIN_ONLY', error: 'Only admin can run ilovepdf-test.' };
    }
    const data = await res.json().catch(() => null);
    if (!data) {
      return { success: false, code: 'BAD_RESPONSE', error: `Server answered ${res.status} without JSON.` };
    }
    return data as IloveTestResult;
  } catch (e: any) {
    return { success: false, code: 'NETWORK', error: String(e?.message || e) };
  }
}

export function formatIloveTest(r: IloveTestResult): string {
  if (r.code === 'ADMIN_ONLY') return '🔒 Only admin can run ilovepdf-test.';
  const head = r.success ? '✅ iLovePDF test passed' : '❌ iLovePDF test failed';
  const lines = [head];
  if (r.ms !== undefined) lines.push(`Total time: ${r.ms} ms`);
  if (r.config) {
    lines.push(
      `Keys: public=${r.config.publicKeySet ? 'set' : 'MISSING'}, secret=${r.config.secretKeySet ? 'set' : 'missing'}, gemini=${r.config.geminiKeySet ? 'set' : 'MISSING'}`,
      `Region: ${r.config.region} · Tools: ${r.config.toolsCount}`,
    );
  }
  const fmtProbe = (label: string, p?: IloveGroupProbe) => {
    if (!p) return;
    if (p.ok) {
      const credits = p.remainingCredits !== undefined ? ` · credits: ${p.remainingCredits}` : '';
      const srv = p.server ? ` · ${p.server}` : '';
      lines.push(`✅ ${label}: ok (${p.ms ?? 0} ms, HTTP ${p.status ?? 200}${srv}${credits})`);
    } else {
      lines.push(`❌ ${label}: ${p.error || p.code || 'failed'}${p.status ? ` (HTTP ${p.status})` : ''}`);
    }
  };
  fmtProbe('iLovePDF', r.pdf);
  fmtProbe('iLoveIMG', r.img);
  if (r.gemini) {
    if (r.gemini.ok) {
      lines.push(`✅ Gemini (${r.gemini.model || 'unknown'}): ok (${r.gemini.ms ?? 0} ms) → ${JSON.stringify(r.gemini.parsed)}`);
    } else {
      lines.push(`❌ Gemini (${r.gemini.model || 'unknown'}): ${r.gemini.error || r.gemini.code || 'failed'}`);
    }
  }
  if (!r.config && !r.pdf && !r.img && !r.gemini) {
    lines.push(`Error: ${r.code || 'unknown'}`, `Detail: ${r.error || '-'}`);
  }
  return lines.join('\n');
}
