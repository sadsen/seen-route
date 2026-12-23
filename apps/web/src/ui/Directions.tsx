import { ArrowDown, ArrowDownUp, ArrowUp, Info, LocateFixed, MapPinned, Plus, Trash2, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { BOXED } from '../trial/flag.ts';
import { fillSlot, HERE, myLocation, setStops, startHere } from '../data/actions.ts';
import { set, tx, useStore, type Slot } from '../data/store.ts';
import { fly } from '../map/MapView.tsx';
import { cnt } from './kit.tsx';
import { SearchBox } from './Search.tsx';

/** From / to box, always visible: the start defaults to the current location, and every field can be typed in, picked on the map or swapped. */
export function Directions({ children }: { children?: ReactNode }) {
  const stops = useStore((s) => s.stops), needStart = useStore((s) => s.needStart), geo = useStore((s) => s.geo), me = useStore((s) => s.me), locating = useStore((s) => s.locating), [open, setOpen] = useState<Slot | null>(null);
  useEffect(() => setOpen(null), [stops, needStart]);
  const start = needStart ? undefined : stops[0], end = needStart ? stops.at(-1) : stops.length > 1 ? stops.at(-1) : undefined, first = needStart ? 0 : 1;
  const mid = stops.map((x, i) => ({ x, i })).slice(first, end ? -1 : undefined).filter((q) => !q.x.via), shaping = stops.filter((x) => x.via).length;
  // the field that still has to be filled is open without being asked for
  const editing: Slot | null = open ?? (!end ? 'end' : !start && !locating ? 'start' : null);
  const move = (i: number, d: number) => { const l = [...stops], [x] = l.splice(i, 1); l.splice(i + d, 0, x!); setStops(l); };
  const allow = async () => { if (needStart) return startHere(); set({ locating: true }); const p = await myLocation(); set({ locating: false }); if (p) fly(p, 14); };
  const place = (slot: Slot) => (slot === 'start' ? start : slot === 'end' ? end : typeof slot === 'number' ? stops[slot] : undefined);
  const editor = (slot: Slot) => {
    const label = slot === 'start' ? tx('بحث عن نقطة الانطلاق', 'Search for a start') : slot === 'end' ? tx('بحث عن وجهة', 'Search for a destination') : tx('بحث عن محطة', 'Search for a stop'), now = place(slot);
    return <SearchBox label={label} autoFocus={open === slot} placeholder={slot === 'start' ? tx('من أين تنطلق؟', 'Where from?') : slot === 'end' ? tx('إلى أين؟', 'Where to?') : tx('أضف محطة', 'Add a stop')} onPick={(p) => fillSlot(slot, p)}
      quick={<div className="btns">
        {slot === 'start' && <button className={`btn ${BOXED ? '' : 'main'}`} onClick={() => void startHere()}><LocateFixed size={18} />{geo === 'granted' || BOXED ? HERE() : tx('اسمح بموقعي الحالي', 'Allow my current location')}</button>}
        <button className="btn" onClick={() => set({ pickFor: slot, sheet: 'peek' })}><MapPinned size={18} />{tx('اختر من الخريطة', 'Choose on map')}</button>
        {now && <button className="btn" onClick={() => set({ picked: { point: now.point, name: now.name }, panel: 'point' })}><Info size={18} />{tx('تفاصيل المكان', 'Place details')}</button>}
      </div>} />;
  };
  const row = (slot: Slot, dot: string, cls: string, tag: string, value: ReactNode, tools?: ReactNode) => <li key={String(slot)} className={`${cls} ${editing === slot ? 'editing' : ''}`}><span className="dot" aria-hidden>{dot}</span>
    <div className="slot"><small>{tag}</small>{editing === slot ? editor(slot) : <button className="name" onClick={() => setOpen(slot)}>{value}</button>}</div>
    {editing === slot ? open === slot && <button className="icon" onClick={() => setOpen(null)} aria-label={tx('إلغاء', 'Cancel')}><X size={18} /></button> : tools}</li>;
  const side = (x?: { side?: string }) => (x?.side && x.side !== 'any' ? <small> · {x.side === 'right' ? tx('الوصول يمينًا', 'arrive right side') : tx('الوصول يسارًا', 'arrive left side')}</small> : null);
  const named = (x?: { name?: string }) => <bdi>{x?.name ?? tx('نقطة على الخريطة', 'Point on map')}</bdi>;
  return <div className="box">
    <div className="dir"><ol className="stops">
      {row('start', '', 'from', tx('من', 'From'), start ? named(start) : locating ? <span>{HERE()} <small>{tx('نحدد موقعك…', 'locating…')}</small></span> : BOXED ? <span className="hintv">{tx('حدد نقطة الانطلاق', 'Choose a start')}</span> : <span>{HERE()}{geo === 'granted' && me?.accuracyM != null && <small> · {tx(`بدقة ${Math.round(me.accuracyM)} م`, `±${Math.round(me.accuracyM)} m`)}</small>}</span>,
        !start && !locating && !BOXED && geo !== 'granted' ? <button className="btn allow" onClick={() => void allow()}><LocateFixed size={17} />{geo === 'denied' || geo === 'failed' ? tx('أعد المحاولة', 'Try again') : tx('اسمح بالموقع', 'Allow location')}</button> : null)}
      {mid.map(({ x, i }, k) => row(i, String(k + 1), 'mid', tx('محطة', 'Stop'), named(x), <>
        <button className="icon" disabled={k === 0} onClick={() => move(i, -1)} aria-label={tx('تحريك لأعلى', 'Move up')}><ArrowUp size={18} /></button><button className="icon" disabled={k === mid.length - 1} onClick={() => move(i, 1)} aria-label={tx('تحريك لأسفل', 'Move down')}><ArrowDown size={18} /></button>
        <button className="icon" onClick={() => setStops(stops.filter((_, q) => q !== i))} aria-label={tx('حذف المحطة', 'Remove stop')}><Trash2 size={18} /></button></>))}
      {open === 'via' && row('via', '+', 'mid', tx('محطة', 'Stop'), null)}
      {row('end', '', 'to', tx('إلى', 'To'), <>{named(end)}{side(end)}</>)}
    </ol>
      {start && end && <div className="dir-tools"><button className="icon swap" onClick={() => setStops([...stops].reverse())} aria-label={tx('اعكس الاتجاه', 'Swap start and destination')}><ArrowDownUp size={20} /></button><button className="icon swap" onClick={() => setOpen('via')} aria-label={tx('أضف محطة', 'Add a stop')}><Plus size={20} /></button></div>}
    </div>
    {!start && !locating && (geo === 'denied' ? <div className="msg warn" data-testid="geo">{tx('الموقع محجوب لهذه الصفحة. اضغط رمز القفل أو الإعدادات بجانب العنوان، ثم «الموقع» ثم «سماح»، وأعد المحاولة. على الآيفون: الإعدادات، ثم الخصوصية والأمن، ثم خدمات الموقع.', 'Location is blocked for this page. Press the lock or settings icon beside the address, set Location to Allow, then try again. On iPhone: Settings, Privacy & Security, Location Services.')}</div>
      : geo === 'failed' ? <div className="msg warn" data-testid="geo">{tx('لم يرسل الجهاز موقعه. شغّل خدمة الموقع وأعد المحاولة، أو اختر نقطة الانطلاق بالبحث أو من الخريطة.', 'The device sent no position. Turn location on and try again, or pick a start by searching or on the map.')}</div>
      : needStart && <small>{BOXED ? tx('بقيت نقطة الانطلاق. الموقع الفعلي محجوب داخل صفحات Claude، ويعمل عند فتح سين من رابطه المستقل. ابحث عنها الآن أو اخترها من الخريطة.', 'One thing left: the start. Pages inside Claude cannot read the location; it works when SEEN is opened from its own address. For now, search or choose on the map.') : tx('بقيت نقطة الانطلاق. اسمح بالموقع أو ابحث عنها أو اخترها من الخريطة.', 'One thing left: the start. Allow location, search, or choose it on the map.')}</small>)}
    {shaping > 0 && <small>{`${cnt(shaping, ['نقطة تشكيل واحدة', 'نقطتا تشكيل', 'نقاط تشكيل', 'نقطة تشكيل'], ['shaping point', 'shaping points'])}. ${tx('اضغط النقطة البيضاء على الخريطة لحذفها.', 'Press a white dot on the map to remove it.')}`}</small>}
    {start && end && open === null && children && <div className="btns" style={{ marginTop: 8 }}>{children}</div>}
  </div>;
}
