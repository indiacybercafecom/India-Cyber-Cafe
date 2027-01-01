/**
 * Big phrase corpus for the local /tools engine ("local model").
 * Every line here must be understood WITHOUT the AI (status never UNRESOLVED),
 * and must give exactly the expected plan. Add a line whenever a real chat goes wrong.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commitTurn, createChatState, readPageOrientations, resolveLocal, type FileInfo } from './toolsPlanCore.ts';

const PDF10: FileInfo[] = [{ name: 'notes.pdf', type: 'application/pdf', size: 1000, pages: 10 }];
const IMG2: FileInfo[] = [1, 2].map(i => ({ name: `Screenshot_${i}.jpg`, type: 'image/jpeg', size: 10 }));
const IMG3: FileInfo[] = [1, 2, 3].map(i => ({ name: `s${i}.jpg`, type: 'image/jpeg', size: 10 }));

const one = (text: string, files: FileInfo[]) => resolveLocal(text, files, createChatState());
const args = (o: any) => o.result.plan?.args;

/* ---------- PDF to Image: pages ---------- */
const PDF_PAGES: [string, string][] = [
  ['pdf ko jpg me convert karo', 'all'], ['convert all pages to png', 'all'], ['sab page chahiye', 'all'],
  ['page 1 to 5 png me', '1-5'], ['1 se 5 tak', '1-5'], ['2-4', '2-4'], ['page 2,4,6', '2,4,6'], ['page 2 se 4 tak', '2-4'],
  ['pehla page', '1'], ['first page only', '1'], ['sirf dusra page', '2'], ['dusre aur teesre page', '2-3'],
  ['pehle 3 page', '1-3'], ['first 3 pages', '1-3'], ['last 2 pages', '9-10'], ['last page', '10'], ['aakhri page', '10'], ['akhri page chahiye', '10'],
  ['odd pages', '1,3,5,7,9'], ['even pages', '2,4,6,8,10'], ['page 3 ko chhod ke sab', '1-2,4-10'], ['page 1 and last page', '1,10'],
  ['page 5 se aage', '5-10'], ['page 5 onwards', '5-10'], ['page 5 ke baad', '6-10'], ['from page 3 to end', '3-10'], ['3 se last tak', '3-10'],
  ['upto page 4', '1-4'], ['page 6 tak', '1-6'],
  ['mujhe page 4 ki photo chahiye', '4'], ['4th page ki image', '4'], ['page no. 7', '7'], ['7 number page', '7'], ['7 no page', '7'],
  ['पीडीएफ को फोटो बनाओ', 'all'], ['सिर्फ पेज ३ और ४', '3-4'], ['srf pej 2 aur 3 chaiye', '2-3'], ['pages two and three', '2-3'],
];
test('PDF to Image: page phrases', () => {
  for (const [msg, pages] of PDF_PAGES) {
    const o = one(msg, PDF10);
    assert.equal(o.status, 'RESOLVED', `${msg} -> ${o.reason}`);
    assert.equal(args(o)?.pages, pages, msg);
  }
});

const PDF_SETTINGS: [string, Record<string, string>][] = [
  ['png', { format: 'png' }], ['jpg', { format: 'jpeg' }], ['jpeg me do', { format: 'jpeg' }], ['png me chahiye', { format: 'png' }],
  ['png nahi jpg chahiye', { format: 'jpeg' }], ['normal quality png', { format: 'png', quality: 'normal' }], ['hd me chahiye', { quality: 'high' }],
  ['high quality me do', { quality: 'high' }], ['quality kam karo', { quality: 'normal' }], ['images me badlo', { format: 'jpeg' }], ['photo bana do', { format: 'jpeg' }],
];
test('PDF to Image: format and quality', () => {
  for (const [msg, want] of PDF_SETTINGS) {
    const o = one(msg, PDF10);
    assert.equal(o.status, 'RESOLVED', `${msg} -> ${o.reason}`);
    for (const [k, v] of Object.entries(want)) assert.equal(args(o)?.[k], v, `${msg}: ${k}`);
  }
});

/* ---------- Images to PDF: orientation, per page ---------- */
const ORIENT: [string, string, string][] = [ // message, orientation, turns (3 photos)
  ['landscape', 'landscape', ''], ['sab landscape', 'landscape', ''], ['sabko landscape kar do', 'landscape', ''], ['make pdf landscape a4', 'landscape', ''],
  ['portrait', 'portrait', ''], ['sab khade', 'portrait', ''], ['landscape nahi portrait chahiye', 'portrait', ''], ['auto orientation', 'auto', ''],
  ['1 ko landscape', 'auto', '1:L'], ['1 ko portrait', 'auto', '1:P'], ['2 ko landscape karo', 'auto', '2:L'], ['Page 2 ko landscape karo', 'auto', '2:L'],
  ['page 2 landscape', 'auto', '2:L'], ['2nd landscape', 'auto', '2:L'], ['3rd ko landscape', 'auto', '3:L'], ['image 2 horizontal', 'auto', '2:L'],
  ['photo no 2 ko landscape karo', 'auto', '2:L'], ['Page 2 no landscape chahiye', 'auto', '2:L'], ['page 3 wala landscape', 'auto', '3:L'],
  ['pehli photo landscape', 'auto', '1:L'], ['first image landscape', 'auto', '1:L'], ['dusri photo ko aada karo', 'auto', '2:L'], ['teesri wali photo aadi', 'auto', '3:L'],
  ['last page landscape', 'auto', '3:L'], ['last wali landscape', 'auto', '3:L'], ['odd pages landscape', 'auto', '1:L,3:L'],
  ['1 aur 3 landscape', 'auto', '1:L,3:L'], ['1 aur 2 ko landscape', 'auto', '1:L,2:L'], ['1 se 2 landscape', 'auto', '1:L,2:L'], ['2 aur 3 ko khada karo', 'auto', '2:P,3:P'],
  ['1 landscape 2 portrait', 'auto', '1:L,2:P'], ['1 ko landscape aur 2 ko portrait', 'auto', '1:L,2:P'],
  ['1,2 landscape baki portrait', 'portrait', '1:L,2:L'], ['portrait, 2 ko landscape', 'portrait', '2:L'], ['sab portrait but 2 landscape', 'portrait', '2:L'],
  ['landscape for page 2 and portrait for 3', 'auto', '2:L,3:P'], ['make page 3 landscape', 'auto', '3:L'], ['page 1 ko seedha rakho', 'auto', '1:P'],
  ['1 2 3 sab landscape', 'landscape', ''],
];
test('Images to PDF: orientation phrases (3 photos)', () => {
  for (const [msg, orientation, turns] of ORIENT) {
    const o = one(msg, IMG3);
    assert.equal(o.status, 'RESOLVED', `${msg} -> ${o.reason}`);
    assert.equal(args(o)?.orientation, orientation, `${msg}: orientation`);
    assert.equal(args(o)?.turns, turns, `${msg}: turns`);
    assert.equal(args(o)?.pageSize, 'a4', msg);
  }
});

test('screenshot bug: "1 ko landscape" with 2 photos turns ONLY page 1', () => {
  let st = createChatState();
  const steps: [string, string, string][] = [
    ['Convert', 'auto', ''], ['1 ko landscape', 'auto', '1:L'], ['1 ko portrait', 'auto', '1:P'], ['Page 2 ko landscape karo', 'auto', '1:P,2:L'],
    ['sab portrait', 'portrait', ''], ['2 ko landscape', 'portrait', '2:L'], ['baki landscape', 'landscape', ''],
  ];
  for (const [msg, orientation, turns] of steps) {
    const o = resolveLocal(msg, IMG2, st);
    assert.equal(o.status, 'RESOLVED', msg);
    assert.equal(args(o).orientation, orientation, `${msg}: orientation`);
    assert.equal(args(o).turns, turns, `${msg}: turns`);
    st = commitTurn(st, msg, o.result, o.status, 'local');
  }
  const note = (resolveLocal('1 ko landscape', IMG2, createChatState()).result as any).note;
  assert.match(note, /Page 1 will be landscape/);
});

test('Images to PDF: other settings, never the AI', () => {
  const cases: [string, Record<string, string>][] = [
    ['make pdf', {}], ['pdf bana do', {}], ['pdf bnao', {}], ['photos ko pdf me badlo', {}], ['ek pdf me jod do', {}], ['convert', {}],
    ['a4 size me', { pageSize: 'a4' }], ['same size', { pageSize: 'fit' }], ['reverse order', { order: 'reverse' }], ['ulta order', { order: 'reverse' }],
    ['naam se sort karo', { order: 'by_name' }], ['3 photos ki pdf', {}],
  ];
  for (const [msg, want] of cases) {
    const o = one(msg, IMG3);
    assert.equal(o.status, 'RESOLVED', `${msg} -> ${o.reason}`);
    assert.equal((o.result as any).plan.tool, 'images_to_pdf', msg);
    for (const [k, v] of Object.entries(want)) assert.equal(args(o)[k], v, `${msg}: ${k}`);
  }
});

test('Images: local answers for things the tool cannot do (no AI, no wrong plan)', () => {
  for (const msg of ['remove photo 2', 'photo 2 hata do', 'sirf 1 aur 3 ki pdf']) assert.equal(one(msg, IMG3).reason, 'image_select', msg);
  for (const msg of ['rotate page 2', 'page 2 ghuma do']) assert.equal(one(msg, IMG3).reason, 'rotate_images', msg);
  assert.equal(one('5 ko landscape', IMG3).status, 'NEEDS_CLARIFICATION');
  assert.equal(one('page 2 as png', IMG3).reason, 'image_has_no_pages');
  assert.equal(one('compress kar do', IMG3).reason, 'unsupported_tool');
});

test('orientation reader unit cases', () => {
  assert.equal(readPageOrientations('make pdf', 3), null);
  assert.equal(readPageOrientations('landscape', 3)!.global, 'landscape');
  assert.deepEqual([...readPageOrientations('1 ko landscape', 2)!.pages], [[1, 'landscape']]);
  assert.deepEqual(readPageOrientations('7 ko landscape', 3)!.outOfRange, [7]);
  assert.equal(readPageOrientations('1 landscape baki portrait', 3)!.rest, 'portrait');
});

test('PDF chats never use the AI for known phrasing (multi-turn)', () => {
  let st = createChatState();
  const steps: [string, string][] = [['pdf to jpg', 'all'], ['pehle 3 page', '1-3'], ['aakhri page bhi', '1-3,10'], ['page 2 hata do', '1,3,10'], ['page 5 se aage', '5-10'], ['sab pages', 'all']];
  for (const [msg, pages] of steps) {
    const o = resolveLocal(msg, PDF10, st);
    assert.equal(o.status, 'RESOLVED', `${msg} -> ${o.reason}`);
    assert.equal(args(o).pages, pages, msg);
    st = commitTurn(st, msg, o.result, o.status, 'local');
  }
});

test('genuinely unknown text still goes to the AI', () => {
  for (const msg of ['mausam kaisa rahega kal Indore mein', 'who won the cricket match yesterday']) assert.equal(one(msg, PDF10).status, 'UNRESOLVED', msg);
});

test('robustness: random word salad never throws and always returns a result', () => {
  const W = ['page', '1', '2', '3', '12', 'ko', 'landscape', 'portrait', 'baki', 'sab', 'nahi', 'hata', 'do', 'png', 'jpg', 'pdf', 'bana', 'last', 'pehli', 'se', 'tak', 'aur', 'only', 'bhi', 'a4', 'fit', 'ulta', 'rotate', '', '०', '२', 'पेज', 'फोटो', '😀', 'odd', 'even', 'aage'];
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let i = 0; i < 3000; i++) {
    const msg = Array.from({ length: 1 + Math.floor(rnd() * 7) }, () => W[Math.floor(rnd() * W.length)]).join(' ');
    for (const files of [PDF10, IMG3, [...PDF10, ...IMG2], []]) {
      const o = resolveLocal(msg, files, createChatState());
      assert.ok(['RESOLVED', 'NEEDS_CLARIFICATION', 'UNRESOLVED'].includes(o.status), msg);
      if (o.result.kind === 'plan' && o.result.plan.tool === 'images_to_pdf') assert.match(String((o.result.plan.args as any).turns), /^(\d+:[LP](,\d+:[LP])*)?$/, msg);
    }
  }
});

test('bot replies are always short, simple English', async () => {
  const { plainEnglish, FALLBACK_REPLY, validateAiAction } = await import('./toolsPlanCore.ts');
  assert.equal(plainEnglish('आप PDF अपलोड करें'), FALLBACK_REPLY);
  assert.equal(plainEnglish('Aap PDF upload karo please'), FALLBACK_REPLY);
  assert.equal(plainEnglish('Please upload a PDF. Then say convert. Then wait. Then download.'), 'Please upload a PDF. Then say convert.');
  assert.equal(plainEnglish('**Upload** a PDF.'), 'Upload a PDF.');
  const r: any = validateAiAction({ tool: 'reply', args: { message: 'Mausam ke liye app dekhiye, main sirf files convert karta hu.' } }, 'mausam kaisa hai', PDF10, null);
  assert.equal(r.message, FALLBACK_REPLY);
  // every local reply / note in the corpus is plain English (no Devanagari, no Hinglish), even for Hindi input
  const msgs = ['पीडीएफ को फोटो बनाओ', 'सिर्फ पेज ३ और ४', '1 ko landscape', 'photo 2 hata do', 'rotate page 2', '5 ko landscape', 'page 2 as png', 'compress kar do', 'namaste', 'pehle wali setting', 'sirf page 15', 'jpg me do'];
  for (const m of msgs) for (const files of [PDF10, IMG3, [] as FileInfo[]]) {
    const r = resolveLocal(m, files, createChatState()).result as any;
    const out = r.kind === 'reply' ? r.message : r.note || '';
    assert.equal(plainEnglish(out), out.replace(/\s+/g, ' ').trim() === '' ? '' : plainEnglish(out), m);
    assert.doesNotMatch(out, /[\u0900-\u097F]|\b(karo|chahiye|hatao|sirf|bhi|nahi)\b/i, `${m}: ${out}`);
    assert.ok(out.length <= 160, `${m}: too long: ${out}`);
  }
});

test('PDF: "photo 2" means page 2; mixed Hindi + Hinglish message', () => {
  const cases: [string, string][] = [['Photo 2 hata do', '1,3-10'], ['Remove page no 2', '1,3-10'], ['image 3 chahiye', '3'], ['sirf photo 4 aur 5', '4-5'],
    ['पीडीएफ को फोटो बनाओ, 1 ko landscape, photo 2 hata do', '1,3-10'], ['pdf to photos', 'all'], ['convert to 3 images', 'all']];
  for (const [msg, pages] of cases) {
    const o = one(msg, PDF10);
    assert.equal(o.status, 'RESOLVED', msg);
    assert.equal(args(o).pages, pages, msg);
  }
  assert.match((one('पीडीएफ को फोटो बनाओ, 1 ko landscape, photo 2 hata do', PDF10).result as any).note, /only for photos to PDF/);
  let st = createChatState();
  for (const [msg, pages] of [['pdf ko jpg karo', 'all'], ['Photo 2 hata do', '1,3-10'], ['photo 5 bhi hata do', '1,3-4,6-10']]) {
    const o = resolveLocal(msg, PDF10, st);
    assert.equal(args(o).pages, pages, msg);
    st = commitTurn(st, msg, o.result, o.status, 'local');
  }
  const img = one('photos ki pdf banao, 1 ko landscape, photo 2 hata do', IMG3);
  assert.equal(args(img).turns, '1:L');
  assert.match((img.result as any).note, /tap ×/);
});

/* ---------- Images to PDF: page size / order words are settings, not PDF pages (screenshot bug 2027-01-01) ---------- */
const IMG5: FileInfo[] = [1, 2, 3, 4, 5].map(i => ({ name: `p${i}.png`, type: 'image/png', size: 10 }));
const IMG_SETTINGS: [string, Record<string, string>][] = [
  ['page size same as image rahe', { pageSize: 'fit' }], ['page size same as image', { pageSize: 'fit' }], ['same as image', { pageSize: 'fit' }],
  ['image jitna page', { pageSize: 'fit' }], ['photo jitna bada page', { pageSize: 'fit' }], ['page size fit', { pageSize: 'fit' }],
  ['page ka size image jaisa', { pageSize: 'fit' }], ['page size original rakho', { pageSize: 'fit' }], ['image ke size ka page', { pageSize: 'fit' }],
  ['bina margin ke', { pageSize: 'fit' }], ['margin mat do', { pageSize: 'fit' }], ['margin hatao', { pageSize: 'fit' }], ['white border nahi chahiye', { pageSize: 'fit' }],
  ['same size as photo', { pageSize: 'fit' }], ['photo ke size me', { pageSize: 'fit' }], ['page size image ke barabar', { pageSize: 'fit' }], ['size same rakho', { pageSize: 'fit' }],
  ['a4 nahi image size', { pageSize: 'fit' }], ['fit nahi a4', { pageSize: 'a4' }], ['page size a4', { pageSize: 'a4' }], ['a4 size page', { pageSize: 'a4' }],
  ['page a4 rakho', { pageSize: 'a4' }], ['a4 paper par', { pageSize: 'a4' }], ['pdf bana do page size same as image', { pageSize: 'fit' }],
  ['page order ulta', { order: 'reverse' }], ['pages reverse order me', { order: 'reverse' }], ['page ka order naam se', { order: 'by_name' }], ['naam ke hisab se order', { order: 'by_name' }],
  ['page portrait rakho', { orientation: 'portrait' }], ['sab page landscape me', { orientation: 'landscape' }],
];
test('Images to PDF: page size / order phrases never turn into "upload a PDF"', () => {
  for (const [msg, want] of IMG_SETTINGS) {
    const o = one(msg, IMG5);
    assert.equal(o.status, 'RESOLVED', `${msg} -> ${o.reason}`);
    assert.equal((o.result as any).plan?.tool, 'images_to_pdf', msg);
    for (const [k, v] of Object.entries(want)) assert.equal(args(o)?.[k], v, `${msg}: ${k}`);
  }
});
test('screenshot bug: after making a PDF, "page size same as image rahe" stays Images to PDF', () => {
  let st = createChatState();
  for (const m of ['pdf bana do', 'ok', 'page size same as image rahe']) {
    const o = resolveLocal(m, IMG5, st);
    st = commitTurn(st, m, o.result, o.status, 'local');
    if (m.startsWith('page')) { assert.equal((o.result as any).plan?.tool, 'images_to_pdf'); assert.equal(args(o).pageSize, 'fit'); }
  }
});
test('"page size" alone asks locally; PDF explains page size', () => {
  const a = one('page size', IMG5);
  assert.equal(a.reason, 'ask_page_size');
  const b = one('page size same rakho', [{ name: 'a.pdf', type: 'application/pdf', size: 1, pages: 3 }]);
  assert.equal(b.reason, 'pdf_page_size');
});

/* ---------- Images to PDF: custom photo order (same as Move left / right on the page) ---------- */
const SEQ: [string[], string][] = [
  [['photo 3 ko pehle rakho'], '3,1,2,4,5'], [['3 ko pehle'], '3,1,2,4,5'], [['3rd photo sabse pehle'], '3,1,2,4,5'], [['1 ko last me'], '2,3,4,5,1'],
  [['pehli photo ko last me'], '2,3,4,5,1'], [['2 aur 3 swap karo'], '1,3,2,4,5'], [['photo 1 aur 5 ki jagah badlo'], '5,2,3,4,1'],
  [['order 5 4 3 2 1'], '5,4,3,2,1'], [['order 3,1,2'], '3,1,2,4,5'], [['3 ko 1 ke baad'], '1,3,2,4,5'], [['5 ko 2 se pehle'], '1,5,2,3,4'],
  [['move 4 to first'], '4,1,2,3,5'], [['put photo 2 at the end'], '1,3,4,5,2'], [['photo 4 after 1'], '1,4,2,3,5'],
  [['3 ko pehle', '1 ko last me'], '3,2,4,5,1'], [['3 ko pehle', 'ulta karo'], ''], [['order 2 1', 'same order'], ''], [['3 ko pehle', 'a4 landscape'], '3,1,2,4,5'],
];
test('Images to PDF: custom photo order from chat', () => {
  for (const [turns, want] of SEQ) {
    let st = createChatState(); let o: any;
    for (const m of turns) { o = resolveLocal(m, IMG5, st); st = commitTurn(st, m, o.result, o.status, 'local'); }
    assert.equal(o.result.plan?.args?.sequence, want, turns.join(' | '));
  }
  for (const m of ['1 ko landscape', 'page 2 landscape', 'pehli photo landscape', 'pdf bana do', 'a4 me', 'last page landscape', 'first image landscape']) {
    const o: any = one(m, IMG5);
    assert.ok(!o.result.plan?.args?.sequence, `${m} must not reorder`);
  }
});
