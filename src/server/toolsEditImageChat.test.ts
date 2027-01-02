/**
 * Edit Image in the /tools chat: local engine routing (no Gemini), args, wrong/missing files,
 * mixed files, multi-turn follow-ups and regressions for the PDF / Images-to-PDF tools.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { commitTurn, createChatState, getTool, resolveLocal, sanitizePlan, type FileInfo } from './toolsPlanCore';

const IMG1: FileInfo[] = [{ name: 'me.jpg', type: 'image/jpeg', size: 200_000 }];
const IMG3: FileInfo[] = [1, 2, 3].map(i => ({ name: `p${i}.jpg`, type: 'image/jpeg', size: 100_000 }));
const PDF10: FileInfo[] = [{ name: 'doc.pdf', type: 'application/pdf', size: 500_000, pages: 10 }];
const NONE: FileInfo[] = [];
const MIX: FileInfo[] = [PDF10[0], IMG1[0]];
const args = (o: any) => o.result.plan?.args;
const tool = (o: any) => o.result.plan?.tool;

test('(a) one photo + edit phrase -> edit_image, resolved locally (0 Gemini calls)', () => {
  const msgs = [
    'bg hatao', 'background remove karo', 'white part hata do', 'is image me jo white part hai use remove karo',
    'watermark lagao India Cyber Cafe', 'watermark "ICC" add karo', 'passport size photo bana do', 'photo 50 kb me chahiye',
    '200x230 kar do', 'black and white', 'grayscale', 'left ghumao', 'mirror kar do', 'vintage filter', 'bright karo',
    'upar likho Happy Birthday', 'bg blue kar do', 'png me chahiye', 'फोटो का बैकग्राउंड हटाओ', 'फोटो 50 केबी में',
    'bakground hatao', 'wotermark lagao', 'pasport size', 'crop karna hai', 'photo compress karo',
  ];
  for (const m of msgs) {
    const o = resolveLocal(m, IMG1, createChatState());
    assert.equal(o.status, 'RESOLVED', `${m} -> ${o.reason}`);
    assert.equal(tool(o), 'edit_image', m);
  }
});

test('(b) args are read right', () => {
  const a = (m: string) => args(resolveLocal(m, IMG1, createChatState()));
  assert.equal(a('photo 50 kb me chahiye').maxKB, 50);
  assert.equal(a('watermark lagao India Cyber Cafe').wmText, 'India Cyber Cafe');
  assert.equal(a('white part hata do').bgKey, 'white');
  assert.equal(a('bg hatao').bgRemove, 1);
  assert.equal(a('passport size photo bana do').preset, 'passport');
  assert.equal(a('200x230 kar do').width, 200);
  assert.equal(a('left ghumao').rotate, 'left');
  assert.equal(a('bg blue kar do').bgFill, '#1E63D6');
  assert.equal(a('crop karna hai').action, 'editor');
  assert.equal(a('bg hatao').action, 'run');
  assert.equal(a('png me chahiye').format, 'png');
  assert.equal(a('bg hatao').fileIndex, 0);
});

test('(c) missing / wrong / mixed files', () => {
  const none = resolveLocal('bg hatao', NONE, createChatState());
  assert.equal(none.status, 'NEEDS_CLARIFICATION');
  assert.equal((none.result as any).message, getTool('edit_image')!.messages.needInput);
  const pdf = resolveLocal('bg hatao', PDF10, createChatState());
  assert.equal(pdf.status, 'NEEDS_CLARIFICATION');
  assert.equal((pdf.result as any).message, getTool('edit_image')!.messages.wrongInput);
  const mix = resolveLocal('watermark lagao', MIX, createChatState());
  assert.equal(tool(mix), 'edit_image');
  assert.equal(args(mix).fileIndex, 1);
});

test('(d) regressions: PDF and Images-to-PDF tools keep working', () => {
  assert.equal(tool(resolveLocal('pdf bana do', IMG3, createChatState())), 'images_to_pdf');
  assert.equal(tool(resolveLocal('photos ko ek pdf me jod do', IMG3, createChatState())), 'images_to_pdf');
  assert.equal(tool(resolveLocal('compress', PDF10, createChatState())), 'compress_pdf');
  const c = resolveLocal('compress', IMG1, createChatState());
  assert.equal(tool(c), 'edit_image'); assert.equal(args(c).maxKB, 200);
  assert.equal(tool(resolveLocal('watermark lagao', PDF10, createChatState())), 'edit_pdf');
  assert.equal(tool(resolveLocal('page 2 ghumao', PDF10, createChatState())), 'edit_pdf');
  assert.equal(resolveLocal('page 2 as png', IMG1, createChatState()).status, 'NEEDS_CLARIFICATION');
});

test('multi-turn follow-ups keep the plan', () => {
  const chain = (msgs: string[], files = IMG1) => {
    let st = createChatState(); let last: any;
    for (const m of msgs) { last = resolveLocal(m, files, st); st = commitTurn(st, m, last.result, last.status, 'local'); }
    return last;
  };
  let o = chain(['bg hatao', 'ab blue karo']);
  assert.equal(tool(o), 'edit_image'); assert.equal(args(o).bgRemove, 1); assert.equal(args(o).bgFill, '#1E63D6');
  o = chain(['watermark lagao ICC', 'neeche right']);
  assert.equal(args(o).wmText, 'ICC'); assert.equal(args(o).wmPos, 'br');
  o = chain(['passport size', '50 kb me']);
  assert.equal(args(o).preset, 'passport'); assert.equal(args(o).maxKB, 50);
  o = chain(['bw karo', 'nahi, vintage']);
  assert.equal(args(o).filter, 'vintage'); assert.equal(args(o).bw, undefined);
});

test('sanitizePlan clamps edit_image args', () => {
  const p: any = sanitizePlan({ tool: 'edit_image', args: { action: 'run', maxKB: 999999, rotate: 'up', filter: 'x', brightness: -500, wmText: '<b>ICC</b>', bgFill: 'blue', ops: 'bg_fill,hack' } }, IMG1);
  assert.equal(p.args.maxKB, 51200); assert.equal(p.args.rotate, undefined); assert.equal(p.args.filter, undefined);
  assert.equal(p.args.brightness, -100); assert.equal(p.args.wmText, 'bICC/b'); assert.equal(p.args.bgFill, '#1E63D6'); assert.equal(p.args.ops, 'bg_fill');
});

test('Gemini fallback: edit_image declaration + prompt, AI args clamped and ops inferred', async () => {
  const { geminiToolDeclarations } = await import('./toolsPlanCore');
  const { buildSystemInstruction } = await import('./toolsIntentService');
  const d: any = geminiToolDeclarations().find((t: any) => t.name === 'edit_image');
  assert.ok(d); for (const k of ['bgRemove', 'wmText', 'maxKB', 'preset', 'fileIndex']) assert.ok(d.parameters.properties[k], k);
  const prompt = buildSystemInstruction();
  assert.match(prompt, /edit_image/);
  assert.doesNotMatch(prompt, /coming soon\)?[^\n]*\bedit\b/i);
  const p: any = sanitizePlan({ tool: 'edit_image', args: { bgRemove: 1, maxKB: 50, wmText: 'ICC' } }, IMG1);
  assert.equal(p.args.ops, 'bg_remove,watermark,max_kb');
});
