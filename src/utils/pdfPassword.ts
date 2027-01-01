/**
 * Universal password prompt for pdf.js loading tasks.
 * Usage: attachPdfPasswordPrompt(pdfjsLib.getDocument({...}), fileName)
 * When the PDF is password protected, a small dialog asks for the password
 * (and again on a wrong one). Cancel rejects the load with a "password" error,
 * so existing error messages keep working. The password never leaves the device.
 */
const WRONG = 2; // pdfjsLib.PasswordResponses.INCORRECT_PASSWORD

export function askPassword(fileName: string | undefined, wrong: boolean): Promise<string | null> {
  return new Promise(resolve => {
    const wrap = document.createElement('div');
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-modal', 'true');
    wrap.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:rgba(15,23,42,.55);display:flex;align-items:center;justify-content:center;padding:16px;font-family:inherit';
    const box = document.createElement('form');
    box.style.cssText = 'width:100%;max-width:360px;background:#fff;border-radius:16px;padding:20px;box-shadow:0 20px 50px rgba(0,0,0,.25);color:#0f172a';
    const title = document.createElement('div');
    title.textContent = 'Password protected PDF';
    title.style.cssText = 'font-weight:700;font-size:17px;color:#000080;margin-bottom:4px';
    const sub = document.createElement('div');
    sub.textContent = wrong ? 'Wrong password. Please try again.' : `Enter the password to open ${fileName ? `"${fileName}"` : 'this PDF'}.`;
    sub.style.cssText = `font-size:14px;margin-bottom:12px;color:${wrong ? '#dc2626' : '#475569'};word-break:break-word`;
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:6px;margin-bottom:14px';
    const input = document.createElement('input');
    input.type = 'password';
    input.autocomplete = 'off';
    input.placeholder = 'PDF password';
    input.setAttribute('aria-label', 'PDF password');
    input.style.cssText = 'flex:1;min-width:0;height:44px;border:1px solid #cbd5e1;border-radius:10px;padding:0 12px;font-size:16px;outline:none';
    const eye = document.createElement('button');
    eye.type = 'button';
    eye.textContent = 'Show';
    eye.style.cssText = 'height:44px;padding:0 12px;border:1px solid #cbd5e1;border-radius:10px;background:#f8fafc;font-size:13px;font-weight:600;color:#334155';
    eye.onclick = () => { input.type = input.type === 'password' ? 'text' : 'password'; eye.textContent = input.type === 'password' ? 'Show' : 'Hide'; input.focus(); };
    const btns = document.createElement('div');
    btns.style.cssText = 'display:flex;gap:8px;justify-content:flex-end';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = 'Cancel';
    cancel.style.cssText = 'height:42px;padding:0 16px;border:1px solid #cbd5e1;border-radius:10px;background:#fff;font-weight:600;color:#334155';
    const ok = document.createElement('button');
    ok.type = 'submit';
    ok.textContent = 'Open PDF';
    ok.style.cssText = 'height:42px;padding:0 18px;border:0;border-radius:10px;background:#f59e42;font-weight:700;color:#000080';
    row.append(input, eye);
    btns.append(cancel, ok);
    box.append(title, sub, row, btns);
    wrap.append(box);
    let done = false;
    const finish = (v: string | null) => {
      if (done) return; done = true;
      document.removeEventListener('keydown', onKey, true);
      wrap.remove();
      resolve(v);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); finish(null); } };
    box.onsubmit = e => { e.preventDefault(); if (input.value) finish(input.value); else input.focus(); };
    cancel.onclick = () => finish(null);
    document.addEventListener('keydown', onKey, true);
    document.body.append(wrap);
    setTimeout(() => input.focus(), 30);
  });
}

export function attachPdfPasswordPrompt<T extends { onPassword?: any; destroy?: () => any }>(task: T, fileName?: string): T {
  if (typeof document === 'undefined') return task;
  (task as any).onPassword = (update: (pw: string) => void, reason: number) => {
    void askPassword(fileName, reason === WRONG).then(pw => {
      if (pw === null) {
        // cancelled: stop loading; the caller sees a "password" error as before
        const err = new Error('This PDF is password protected.');
        err.name = 'PasswordException';
        try { void (task as any).destroy?.(); } catch { /* ignore */ }
        (task as any).__passwordCancelled = err;
        return;
      }
      update(pw);
    });
  };
  return task;
}
