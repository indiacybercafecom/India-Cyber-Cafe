/** In-memory hand-off: the /tools chat passes a PDF to the Edit PDF page (never leaves the device). */
let pending: File | null = null;
export function setPendingEditFile(f: File | null) { pending = f; }
export function takePendingEditFile(): File | null { const f = pending; pending = null; return f; }
