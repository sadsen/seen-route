import { ArrowLeft, ArrowRight, X } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import type { Budget, Level, Text } from '@seen/core';
import { levelText } from '@seen/core';
import { get, set, tx, useStore, type Panel } from '../data/store.ts';

export const L = (t: Text) => t[get().settings.lang];
export const openPanel = (panel: Panel, sheet: 'half' | 'full' = 'full') => set({ panel, sheet });
export const dur = (ms: number) => { const m = Math.max(1, Math.round(ms / 60000)), h = Math.floor(m / 60); return h ? tx(`${h} س${m % 60 ? ` ${m % 60} د` : ''}`, `${h} h${m % 60 ? ` ${m % 60} min` : ''}`) : tx(`${m} د`, `${m} min`); };
export const dist = (m: number) => (m < 1000 ? tx(`${Math.round(m / 10) * 10} م`, `${Math.round(m / 10) * 10} m`) : tx(`${(m / 1000).toFixed(m < 100000 ? 1 : 0)} كم`, `${(m / 1000).toFixed(m < 100000 ? 1 : 0)} km`));
export const day = (d: string | number | Date) => new Date(d).toLocaleDateString('en-CA');
export const clock = (d: string | number | Date) => new Date(d).toLocaleTimeString(get().settings.lang === 'ar' ? 'ar-SA-u-nu-latn' : 'en-GB', { hour: '2-digit', minute: '2-digit' });
/** Arabic counted nouns: [one, two, 3-10, 11+]. */
export const cnt = (n: number, ar: [string, string, string, string], en: [string, string]) => { const r = n % 100; return tx(n === 1 ? ar[0] : n === 2 ? ar[1] : `${n} ${r >= 3 && r <= 10 ? ar[2] : ar[3]}`, `${n} ${n === 1 ? en[0] : en[1]}`); };
export const bytes = (n: number) => (n < 1e6 ? `${Math.round(n / 1e3)} ${tx('ك.ب', 'KB')}` : n < 1e9 ? `${(n / 1e6).toFixed(1)} ${tx('م.ب', 'MB')}` : `${(n / 1e9).toFixed(1)} ${tx('ج.ب', 'GB')}`);
/** Difference as the reader sees it: between the two rounded times on screen. */
export const plus = (ms: number, total = ms) => { const m = Math.round(total / 60000) - Math.round((total - ms) / 60000), t = Math.abs(m) * 60000; return !m ? tx('مثل الأسرع', 'Same as fastest') : m > 0 ? tx(`أطول بـ ${dur(t)}`, `${dur(t)} longer`) : tx(`أقصر بـ ${dur(t)}`, `${dur(t)} shorter`); };
export const budgetText = (b: Budget) => (b.kind === 'none' ? tx('بلا حد', 'No limit') : b.kind === 'minutes' ? tx(`${b.value} ${b.value >= 3 && b.value <= 10 ? 'دقائق' : 'دقيقة'}`, `${b.value} min`) : `${b.value}%`);

export function Head({ title, back, children }: { title: string; back?: Panel; children?: ReactNode }) {
  const rtl = useStore((s) => s.settings.lang) === 'ar', I = rtl ? ArrowRight : ArrowLeft;
  return <div className="sheet-head">{back && <button className="icon" onClick={() => set({ panel: back })} aria-label={tx('رجوع', 'Back')}><I size={22} /></button>}<h2>{title}</h2>{children}</div>;
}
export const Body = ({ children }: { children: ReactNode }) => <div className="sheet-body stack lg">{children}</div>;
export const Close = ({ onClick }: { onClick: () => void }) => <button className="icon" onClick={onClick} aria-label={tx('إغلاق', 'Close')}><X size={22} /></button>;
export function Field({ label, children }: { label: string; children: ReactNode }) { return <label className="field">{label}{children}</label>; }
export function Num({ label, value, set: put, min = 0, max = 1e6, step = 1 }: { label: string; value: number; set: (n: number) => void; min?: number; max?: number; step?: number }) {
  return <Field label={label}><input className="input" type="number" inputMode="decimal" dir="ltr" style={{ textAlign: 'start' }} defaultValue={value} key={value} min={min} max={max} step={step} onBlur={(e) => { const n = Number(e.target.value); if (Number.isFinite(n) && e.target.value !== '') put(Math.min(max, Math.max(min, n))); else e.target.value = String(value); }} /></Field>;
}
export function Switch({ label, hint, on, set: put, disabled }: { label: string; hint?: string; on: boolean; set: (b: boolean) => void; disabled?: boolean }) {
  const id = useId();
  return <div className="row"><label className="grow" htmlFor={id}><span className="t">{label}</span>{hint && <small>{hint}</small>}</label><input id={id} type="checkbox" role="switch" className="switch" checked={on} disabled={disabled} onChange={(e) => put(e.target.checked)} /></div>;
}
export function Seg<T extends string>({ label, value, options, onPick }: { label: string; value: T; options: { v: T; t: string; c?: string }[]; onPick: (v: T) => void }) {
  const move = (e: React.KeyboardEvent, i: number) => {
    const f = document.dir === 'rtl' ? -1 : 1, d = { ArrowRight: f, ArrowLeft: -f, ArrowDown: 1, ArrowUp: -1 }[e.key]; if (!d) return;
    e.preventDefault(); const n = (i + d + options.length) % options.length; onPick(options[n]!.v); (e.currentTarget.parentElement!.children[n] as HTMLElement).focus();
  };
  return <div className="seg" role="radiogroup" aria-label={label}>{options.map((o, i) => <button key={o.v} type="button" role="radio" aria-checked={o.v === value} tabIndex={o.v === value ? 0 : -1} className={o.c} onKeyDown={(e) => move(e, i)} onClick={() => onPick(o.v)}>{o.t}</button>)}</div>;
}
export const LevelSeg = ({ label, value, positive, onPick }: { label: string; value: Level; positive?: boolean; onPick: (l: Level) => void }) =>
  <Seg label={label} value={value} onPick={onPick} options={(['allow', 'avoid', 'forbid'] as const).map((v) => ({ v, t: L(levelText(v, positive)), c: v === 'allow' ? '' : positive && v === 'avoid' ? 'good' : v }))} />;
export const Empty = ({ children }: { children: ReactNode }) => <div className="msg">{children}</div>;
export const Section = ({ title, children }: { title: string; children: ReactNode }) => <section className="stack"><h3>{title}</h3>{children}</section>;
export const Coord = ({ p }: { p: [number, number] }) => <span className="ltr">{p[1].toFixed(5)}, {p[0].toFixed(5)}</span>;
