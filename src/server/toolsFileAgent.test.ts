import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createChatState,
  guardNoFalseReupload,
  resolveAgentLocal,
  resolveLocal,
  type AgentIntentContext,
  type FileCatalogEntry,
} from './toolsPlanCore.js';
import { sanitizeAgentContext, validateAiAgentDecision } from './toolsIntentService.js';

const baseCatalog = (): FileCatalogEntry[] => [
  {
    id: 'u1',
    name: 'sanjay documents for print.pdf',
    type: 'application/pdf',
    size: 379700,
    pages: 1,
    origin: 'upload',
    parentIds: [],
    batchId: 'b-up-1',
    createdAt: 1000,
  },
  {
    id: 'o1',
    name: 'sanjay documents for print-edited.pdf',
    type: 'application/pdf',
    size: 379700,
    pages: 1,
    origin: 'output',
    parentIds: ['u1'],
    operation: 'Edit PDF · Rotate · Left 90° · All pages',
    batchId: 'b-out-1',
    createdAt: 2000,
  },
];

const screenshotCtx = (pending = true): AgentIntentContext => ({
  catalog: baseCatalog(),
  activeFileIds: ['o1'],
  originalFileIds: ['u1'],
  timeline: [
    { id: 't0', fileIds: ['u1'], label: 'Uploaded sanjay documents for print.pdf', kind: 'upload', createdAt: 1000 },
    { id: 't1', fileIds: ['o1'], label: 'Edit PDF · Rotate · Left 90°', kind: 'operation', tool: 'edit_pdf', createdAt: 2000 },
  ],
  cursor: 1,
  pendingPlan: pending ? { tool: 'edit_pdf', args: { action: 'numbers', angle: 'right', pages: 'all', fileIndex: 0 } } : null,
  pendingFileIds: pending ? ['o1'] : [],
});

test('standalone angle rotate phrases route to edit_pdf instead of pdf_to_image', () => {
  const pdf = [{ name: 'sanjay documents for print.pdf', type: 'application/pdf', size: 379700, pages: 1 }];
  for (const [msg, expectedAngle] of [
    ['90 right', 'right'],
    ['90 degree right', 'right'],
    ['90 left', 'left'],
    ['90 degree rotate left', 'left'],
    ['turn left', 'left'],
    ['180 deg', '180'],
  ] as const) {
    const r = resolveLocal(msg, pdf, createChatState());
    assert.equal(r.status, 'RESOLVED', `${msg} should resolve locally`);
    assert.equal(r.result.kind, 'plan', `${msg} should produce a plan`);
    if (r.result.kind === 'plan') {
      assert.equal(r.result.plan.tool, 'edit_pdf', `${msg} should pick edit_pdf`);
      if (r.result.plan.tool === 'edit_pdf') {
        assert.equal(r.result.plan.args.action, 'rotate', `${msg} action should be rotate`);
        assert.equal(r.result.plan.args.angle, expectedAngle, `${msg} angle mismatch`);
      }
    }
  }
});

test('exact screenshot 1 scenario: switches to original upload and re-binds waiting card', () => {
  const ctx = screenshotCtx(true);
  const state = { ...createChatState(), plan: ctx.pendingPlan! };
  const out = resolveAgentLocal('Jo maine upload kiya tha use use karna', ctx, state);
  assert.equal(out.status, 'RESOLVED');
  assert.equal(out.decision.kind, 'select_files');
  if (out.decision.kind === 'select_files') {
    assert.deepEqual(out.decision.fileIds, ['u1']);
    assert.equal(out.decision.rebindPending, true);
    assert.doesNotMatch(out.decision.note, /upload.*again/i);
  }
});

test('multilingual original, previous output, and latest output references', () => {
  const ctx = screenshotCtx(false);
  for (const phrase of [
    'use my original upload',
    'maine jo file pahle di thi wahi use karo',
    'start again from original',
    'original pdf use karo',
  ]) {
    const r = resolveAgentLocal(phrase, ctx, createChatState());
    assert.equal(r.status, 'RESOLVED', phrase);
    assert.equal(r.decision.kind, 'select_files', phrase);
    if (r.decision.kind === 'select_files') assert.deepEqual(r.decision.fileIds, ['u1'], phrase);
  }

  // With two outputs, "use the previous output" picks o1 (not o2).
  const twoOutCtx: AgentIntentContext = {
    catalog: [
      ...baseCatalog(),
      {
        id: 'o2',
        name: 'sanjay-compressed.pdf',
        type: 'application/pdf',
        size: 120000,
        pages: 1,
        origin: 'output',
        parentIds: ['o1'],
        operation: 'Compress PDF',
        batchId: 'b-out-2',
        createdAt: 3000,
      },
    ],
    activeFileIds: ['o2'],
    originalFileIds: ['u1'],
    timeline: [
      ...ctx.timeline,
      { id: 't2', fileIds: ['o2'], label: 'Compress PDF', kind: 'operation', tool: 'compress_pdf', createdAt: 3000 },
    ],
    cursor: 2,
    pendingPlan: null,
    pendingFileIds: [],
  };
  const prevOut = resolveAgentLocal('use the previous output', twoOutCtx, createChatState());
  assert.equal(prevOut.status, 'RESOLVED');
  assert.equal(prevOut.decision.kind, 'select_files');
  if (prevOut.decision.kind === 'select_files') assert.deepEqual(prevOut.decision.fileIds, ['o1']);

  const latestOut = resolveAgentLocal('use the latest output', twoOutCtx, createChatState());
  assert.equal(latestOut.status, 'RESOLVED');
  assert.equal(latestOut.decision.kind, 'select_files');
  if (latestOut.decision.kind === 'select_files') assert.deepEqual(latestOut.decision.fileIds, ['o2']);
});

test('original file + tool in one message binds plan directly to original ID', () => {
  const ctx = screenshotCtx(true);
  const r = resolveAgentLocal('use my original pdf and compress it', ctx, createChatState());
  assert.equal(r.status, 'RESOLVED');
  assert.equal(r.decision.kind, 'plan');
  if (r.decision.kind === 'plan') {
    assert.equal(r.decision.plan.tool, 'compress_pdf');
    assert.deepEqual(r.decision.fileIds, ['u1']);
  }
});

test('undo, redo, and rejection / correction handling', () => {
  const ctx = screenshotCtx(false);
  for (const phrase of ['undo', 'undo karo', 'go back', 'previous file par wapas jao']) {
    const r = resolveAgentLocal(phrase, ctx, createChatState());
    assert.equal(r.status, 'RESOLVED', phrase);
    assert.equal(r.decision.kind, 'undo', phrase);
  }

  const atStart: AgentIntentContext = { ...ctx, cursor: 0, activeFileIds: ['u1'] };
  const undoStart = resolveAgentLocal('undo', atStart, createChatState());
  assert.equal(undoStart.status, 'NEEDS_CLARIFICATION');
  assert.equal(undoStart.decision.kind, 'reply');

  const redoOk = resolveAgentLocal('redo karo', atStart, createChatState());
  assert.equal(redoOk.status, 'RESOLVED');
  assert.equal(redoOk.decision.kind, 'redo');

  const redoEnd = resolveAgentLocal('redo', ctx, createChatState());
  assert.equal(redoEnd.status, 'NEEDS_CLARIFICATION');
  assert.equal(redoEnd.decision.kind, 'reply');

  const rejPending = resolveAgentLocal('ye nahi karna tha', screenshotCtx(true), createChatState());
  assert.equal(rejPending.status, 'RESOLVED');
  assert.equal(rejPending.decision.kind, 'reject');
  if (rejPending.decision.kind === 'reject') {
    assert.equal(rejPending.decision.cancelPending, true);
    assert.equal(rejPending.decision.rollback, false);
  }

  const rejNoPending = resolveAgentLocal("don't do that", screenshotCtx(false), createChatState());
  assert.equal(rejNoPending.status, 'RESOLVED');
  assert.equal(rejNoPending.decision.kind, 'reject');
  if (rejNoPending.decision.kind === 'reject') {
    assert.equal(rejNoPending.decision.cancelPending, false);
    assert.equal(rejNoPending.decision.rollback, true);
  }

  const rejReplace = resolveAgentLocal('actually mujhe compress karna hai', screenshotCtx(true), createChatState());
  assert.equal(rejReplace.status, 'RESOLVED');
  assert.equal(rejReplace.decision.kind, 'reject');
  if (rejReplace.decision.kind === 'reject') {
    assert.equal(rejReplace.decision.plan?.tool, 'compress_pdf');
    assert.equal(rejReplace.decision.cancelPending, true);
  }
});

test('setting undo and original size stay local tool settings', () => {
  const ctx = screenshotCtx(true);
  const state = {
    ...createChatState(),
    plan: { tool: 'compress_pdf' as const, args: { level: 'high' as const, fileIndex: 0 } },
    previousPlans: [{ tool: 'compress_pdf' as const, args: { level: 'low' as const, fileIndex: 0 } }],
  };
  const r = resolveAgentLocal('pehle wali setting rakho', ctx, state);
  assert.equal(r.status, 'RESOLVED');
  assert.equal(r.decision.kind, 'plan');
  if (r.decision.kind === 'plan') {
    assert.equal(r.decision.plan.tool, 'compress_pdf');
    assert.equal((r.decision.plan.args as any).level, 'low');
  }

  const imgCtx: AgentIntentContext = {
    catalog: [{ id: 'i1', name: 'photo.jpg', type: 'image/jpeg', size: 1200, origin: 'upload', parentIds: [], batchId: 'bi1', createdAt: 100 }],
    activeFileIds: ['i1'],
    originalFileIds: ['i1'],
    timeline: [{ id: 't0', fileIds: ['i1'], label: 'Uploaded photo.jpg', kind: 'upload', createdAt: 100 }],
    cursor: 0,
  };
  const imgR = resolveAgentLocal('original size', imgCtx, createChatState());
  assert.equal(imgR.status, 'RESOLVED');
  assert.equal(imgR.decision.kind, 'plan');
  if (imgR.decision.kind === 'plan') {
    assert.equal(imgR.decision.plan.tool, 'images_to_pdf');
    assert.equal((imgR.decision.plan.args as any).pageSize, 'fit');
  }
});

test('multiple upload batches trigger concise clarification for ambiguous original ref', () => {
  const ctx: AgentIntentContext = {
    catalog: [
      { id: 'u1', name: 'doc-a.pdf', type: 'application/pdf', size: 100, pages: 1, origin: 'upload', parentIds: [], batchId: 'b1', createdAt: 1000 },
      { id: 'u2', name: 'doc-b.pdf', type: 'application/pdf', size: 200, pages: 2, origin: 'upload', parentIds: [], batchId: 'b2', createdAt: 2000 },
    ],
    activeFileIds: ['u2'],
    originalFileIds: ['u1', 'u2'],
    timeline: [
      { id: 't0', fileIds: ['u1'], label: 'Uploaded doc-a.pdf', kind: 'upload', createdAt: 1000 },
      { id: 't1', fileIds: ['u2'], label: 'Uploaded doc-b.pdf', kind: 'upload', createdAt: 2000 },
    ],
    cursor: 1,
  };
  const r = resolveAgentLocal('use my original pdf', ctx, createChatState());
  assert.equal(r.status, 'NEEDS_CLARIFICATION');
  assert.equal(r.decision.kind, 'reply');
  if (r.decision.kind === 'reply') {
    assert.match(r.decision.message, /doc-a\.pdf/);
    assert.match(r.decision.message, /doc-b\.pdf/);
  }
});

test('guardNoFalseReupload intercepts false re-upload prompts when compatible files exist', () => {
  const catalog = baseCatalog();
  const guarded = guardNoFalseReupload('Please upload your file again so I can use it.', catalog);
  assert.ok(guarded);
  assert.match(guarded!, /still saved here/i);

  // Truly lacking 2 PDFs for merge -> do NOT intercept
  const singlePdf = [catalog[0]];
  assert.equal(guardNoFalseReupload('Merge PDF needs 2 or more PDF files. Attach them with +.', singlePdf, 'merge_pdf'), null);

  // Vault has only photo, asked for PDF -> do NOT intercept
  const onlyImg: FileCatalogEntry[] = [{ id: 'i1', name: 'a.jpg', type: 'image/jpeg', size: 100, origin: 'upload', parentIds: [], createdAt: 100 }];
  assert.equal(guardNoFalseReupload('Please attach a PDF first.', onlyImg, 'compress_pdf'), null);
});

test('Gemini context sanitization, hallucinated fileId rejection, and reply guardrail', () => {
  const raw = screenshotCtx(true);
  const clean = sanitizeAgentContext({ ...raw, activeFileIds: ['o1', 'ghost-id'] });
  assert.ok(clean);
  assert.deepEqual(clean!.activeFileIds, ['o1']);

  // Hallucinated fileId in select_file must never be accepted
  const badSelect = validateAiAgentDecision(
    { tool: 'select_file', args: { fileIds: ['fake-id'], rebindPending: true } },
    'use original',
    clean!,
    [],
    clean!.pendingPlan || null,
  );
  assert.equal(badSelect.kind, 'reply');
  if (badSelect.kind === 'reply') assert.match(badSelect.message, /still saved here/i);

  // Valid select_file passes with rebindPending preserved
  const goodSelect = validateAiAgentDecision(
    { tool: 'select_file', args: { fileIds: ['u1'], rebindPending: true, note: 'Switched to original.' } },
    'use original',
    clean!,
    [],
    clean!.pendingPlan || null,
  );
  assert.equal(goodSelect.kind, 'select_files');
  if (goodSelect.kind === 'select_files') {
    assert.deepEqual(goodSelect.fileIds, ['u1']);
    assert.equal(goodSelect.rebindPending, true);
  }

  // Gemini false re-upload reply is intercepted
  const badReply = validateAiAgentDecision(
    { tool: 'reply', args: { message: 'Please upload your file again so I can use it.' } },
    'Jo maine upload kiya tha use use karna',
    clean!,
    [],
    clean!.pendingPlan || null,
  );
  assert.equal(badReply.kind, 'reply');
  if (badReply.kind === 'reply') assert.match(badReply.message, /still saved here/i);
});
