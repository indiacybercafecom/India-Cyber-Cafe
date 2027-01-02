/**
 * Edit Image from the /tools chat (lazy-loaded). "run" renders the planned edits on the
 * device and returns the image; "editor" hands the photo + edits to the Edit Image page.
 * No upload: the photo never leaves the browser.
 */
import type { ToolOutput, ToolRunContext } from '../toolHandlers';
import type { ToolPlan } from '../toolsIntent';
import type { EditImageArgs } from '../../server-shared/toolsText';
import { DEFAULT_STATE, EXT, defaultFormat } from './editImageModel';
import { exportOpts, planToState, planToast } from './editImagePlan';
import { setPendingEditImage, tabForArgs } from './editImageHandoff';

export const MAX_CHAT_IMAGE_BYTES = 40 * 1024 * 1024;
const baseName = (name: string) => name.replace(/\.[^.]+$/, '') || 'photo';
export const BG_WARNING = 'Background removal works best on plain backgrounds.';

/** Hand the photo to the editor page. The chat navigates to /tools/image/edit-image after this. */
export function openInEditor(file: File, args: EditImageArgs, text = '') {
  setPendingEditImage({ file, args, tab: tabForArgs(args, text) });
}

export async function run(plan: ToolPlan, ctx: ToolRunContext): Promise<ToolOutput> {
  if (plan.tool !== 'edit_image') throw new Error('Wrong tool');
  const args = plan.args as EditImageArgs;
  const src = ctx.files[Number(args.fileIndex) || 0];
  if (!src) throw new Error('Photo not found. Attach it again with +.');
  if (!/^image\//i.test(src.type) && !/\.(jpe?g|png|webp|gif|bmp|avif)$/i.test(src.name)) throw new Error('This is not a photo. Attach a JPG, PNG or WebP.');
  if (src.size > MAX_CHAT_IMAGE_BYTES) throw new Error('Photo is too big. Max 40 MB.');
  if (args.action === 'editor') throw new Error('Tap "Open editor" to edit this photo.');
  ctx.onProgress('Editing photo', 0, 1);
  const { fileToCanvas, renderImage, exportImage } = await import('./editImage');
  const full = await fileToCanvas(src);
  if (ctx.signal?.aborted) throw new Error('Cancelled');
  const state = planToState(args, DEFAULT_STATE, { w: full.width, h: full.height });
  const { format, maxKB } = exportOpts(args, defaultFormat(src.type, src.name));
  const canvas = renderImage(full, state, 1, 'full');
  const out = await exportImage(canvas, format, 0.92, maxKB || null);
  ctx.onProgress('Editing photo', 1, 1);
  const name = `${baseName(src.name)}-edited.${EXT[out.fmt]}`;
  const warning = [state.bg.remove ? BG_WARNING : '', out.note || ''].filter(Boolean).join(' ') || undefined;
  return { kind: 'image', blob: out.blob, name, url: URL.createObjectURL(out.blob), warning, toast: planToast(args) };
}
