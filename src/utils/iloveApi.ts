/**
 * Client helper for the independent /ilovepdf command powered by iLoveAPI.
 * Zero dependency on India Cyber Cafe's local browser tools.
 */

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
  const res = await fetch('/api/ilovepdf/plan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt, files, activeIds }),
    signal,
  });
  const data = await res.json().catch(() => ({}));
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
      outputs,
    },
  };
}
