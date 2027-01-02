/**
 * Lazy execution handler for the `image_converter` chat tool (browser only).
 * Returns direct `image` output for 1 image, or `converted_images` batch cards + ZIP for 2+ images.
 */
import type { ToolOutput, ToolRunContext } from '../toolHandlers';
import type { ToolPlan } from '../../server-shared/toolsText';
import { FORMAT_META, convertImageFile, isSupportedConverterFile, type ConvertBg, type ConvertedImageItem } from './imageConverter';

const QUALITY_MAP = { low: 0.6, medium: 0.8, high: 0.92 } as const;

export async function run(plan: ToolPlan, ctx: ToolRunContext): Promise<ToolOutput> {
  if (plan.tool !== 'image_converter') throw new Error('Wrong tool');
  const inputs = ctx.files.filter(isSupportedConverterFile);
  if (!inputs.length) {
    throw new Error('Only JPG, PNG, WebP, AVIF, SVG, GIF, BMP and ICO images are supported. HEIC and TIFF are not supported.');
  }
  if (inputs.length > 30) {
    throw new Error('Please convert up to 30 images at a time.');
  }
  const { format, quality, bg, icoSize } = plan.args;
  const effectiveBg: ConvertBg = format === 'jpeg' ? (bg === 'black' ? 'black' : 'white') : 'transparent';
  const q = QUALITY_MAP[quality] ?? 0.92;
  const items: ConvertedImageItem[] = [];
  const warnings: string[] = [];

  for (let i = 0; i < inputs.length; i++) {
    if (ctx.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    ctx.onProgress(`Converting to ${FORMAT_META[format].label}`, i, inputs.length);
    const out = await convertImageFile(inputs[i], { format, quality: q, bg: effectiveBg, icoSize, svgScale: 2 });
    items.push(out);
    if (out.note && !warnings.includes(out.note)) warnings.push(out.note);
  }
  ctx.onProgress(`Converting to ${FORMAT_META[format].label}`, inputs.length, inputs.length);

  if (items.length === 1) {
    const item = items[0];
    return {
      kind: 'image',
      blob: item.blob,
      name: item.name,
      url: item.url,
      warning: warnings[0],
      toast: `Converted to ${FORMAT_META[format].label}`,
    };
  }
  return {
    kind: 'converted_images',
    items,
    format,
    ext: FORMAT_META[format].ext,
    warning: warnings[0],
    toast: `${items.length} images converted to ${FORMAT_META[format].label}`,
  };
}
