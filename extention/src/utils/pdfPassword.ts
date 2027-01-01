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
    row.style.cssText = 'position:relative;margin-bottom:14px';
    const input = document.createElement('input');
    input.type = 'password';
    input.autocomplete = 'off';
    input.placeholder = 'PDF password';
    input.setAttribute('aria-label', 'PDF password');
    input.style.cssText = 'display:block;width:100%;box-sizing:border-box;height:46px;border:1px solid #cbd5e1;border-radius:10px;padding:0 48px 0 12px;font-size:16px;outline:none;color:#0f172a;background:#fff';
    input.onfocus = () => { input.style.borderColor = '#000080'; input.style.boxShadow = '0 0 0 3px rgba(0,0,128,.12)'; };
    input.onblur = () => { input.style.borderColor = '#cbd5e1'; input.style.boxShadow = 'none'; };
    const EYE = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.06 12.35a1 1 0 0 1 0-.7 10.75 10.75 0 0 1 19.88 0 1 1 0 0 1 0 .7 10.75 10.75 0 0 1-19.88 0"/><circle cx="12" cy="12" r="3"/></svg>';
    const EYE_OFF = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.53 13.53 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><path d="m2 2 20 20"/></svg>';
    const eye = document.createElement('button');
    eye.type = 'button';
    eye.innerHTML = EYE;
    eye.setAttribute('aria-label', 'Show password');
    eye.style.cssText = 'position:absolute;right:5px;top:50%;transform:translateY(-50%);width:36px;height:36px;display:flex;align-items:center;justify-content:center;border:0;border-radius:8px;background:transparent;color:#475569;cursor:pointer;padding:0';
    eye.onclick = () => {
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      eye.innerHTML = show ? EYE_OFF : EYE;
      eye.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
      input.focus();
    };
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
