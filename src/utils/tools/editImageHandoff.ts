/**
 * In-memory hand-off: the /tools chat passes a photo + the planned edits to the Edit Image page
 * (like editPdfHandoff.ts). Nothing leaves the device.
 */
import type { EditImageArgs } from '../../server/toolsText';

export type EditImageTab = 'select' | 'crop' | 'rotate' | 'resize' | 'adjust' | 'filters' | 'text' | 'draw' | 'blur' | 'watermark' | 'logo' | 'background' | 'border';
export interface PendingEditImage { file: File; args: EditImageArgs; tab: EditImageTab }

let pending: PendingEditImage | null = null;
export function setPendingEditImage(p: PendingEditImage | null) { pending = p; }
export function takePendingEditImage(): PendingEditImage | null { const p = pending; pending = null; return p; }

/** Which editor tab fits what the user asked for ("crop karna hai" -> crop, "chehra chhupao" -> blur). */
export function tabForArgs(args: EditImageArgs, text = ''): EditImageTab {
  const t = text.toLowerCase();
  if (/\b(crop|kaat|kaato|cut)\b/.test(t)) return 'crop';
  if (/\b(chehra|chehre|face|blur|chhupao|chupao|hide|dhundhla)\b/.test(t)) return 'blur';
  if (/\b(draw|pen|sticker)\b/.test(t)) return 'draw';
  if (/\b(seedha|sidha|straighten)\b/.test(t)) return 'rotate';
  const ops = String(args.ops || '').split(',');
  if (ops.includes('watermark')) return 'watermark';
  if (ops.includes('text')) return 'text';
  if (ops.includes('bg_remove') || ops.includes('bg_fill')) return 'background';
  if (ops.includes('preset') || ops.includes('resize')) return 'resize';
  return 'select';
}
