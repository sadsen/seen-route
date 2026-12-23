import { tx } from '../data/store.ts';
/** In-page confirmation: browser dialogs are blocked inside frames and some native shells. */
export function ask(text: string): Promise<boolean> {
  return new Promise((ok) => {
    const d = document.createElement('dialog'), p = document.createElement('p'), row = document.createElement('div'), no = document.createElement('button'), yes = document.createElement('button');
    d.className = 'ask'; p.textContent = text; row.className = 'btns'; yes.className = 'btn danger'; yes.textContent = tx('نعم، احذف', 'Yes, delete'); no.className = 'btn'; no.textContent = tx('إلغاء', 'Cancel');
    yes.onclick = () => d.close('yes'); no.onclick = () => d.close(''); d.onclose = () => { ok(d.returnValue === 'yes'); d.remove(); };
    row.append(yes, no); d.append(p, row); document.body.append(d); d.showModal(); no.focus();
  });
}
