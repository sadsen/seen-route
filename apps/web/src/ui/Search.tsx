import { Clock, Home, Info, LoaderCircle, MapPin, Search as SearchIcon, Star, Briefcase, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { meters, parseCoordinates, type Place } from '@seen/core';
import { search } from '../data/api.ts';
import { errText, openLink } from '../data/actions.ts';
import { get, set, tx, useStore, type PointPick } from '../data/store.ts';
import { dist } from './kit.tsx';

const KIND: Record<string, [string, string]> = { place: ['منطقة', 'Area'], facility: ['منشأة', 'Facility'], parking: ['مواقف', 'Parking'], attraction: ['معلم', 'Attraction'], lodging: ['سكن', 'Lodging'], gate: ['بوابة أو مدخل', 'Gate'], transport: ['نقل', 'Transport'], supermarket: ['تموينات', 'Groceries'], address: ['عنوان', 'Address'], restaurant: ['مطعم', 'Restaurant'], cafe: ['مقهى', 'Cafe'], fuel: ['محطة وقود', 'Fuel'], charging: ['شحن كهربائي', 'EV charging'], mosque: ['مسجد', 'Mosque'], toilets: ['دورة مياه', 'Toilets'], hospital: ['مستشفى', 'Hospital'], rest_area: ['استراحة', 'Rest area'], workshop: ['ورشة', 'Workshop'], street: ['شارع', 'Street'], viewpoint: ['إطلالة', 'Viewpoint'] };
export const kindName = (k: string) => (KIND[k] ? tx(...KIND[k]!) : tx('موقع', 'Place'));

/** Address parts only; other raw tags stay out of sight. */
export function placeDetail(d?: string): string {
  const t = Object.fromEntries((d ?? '').split(';').map((x) => x.split('=') as [string, string]));
  return [[t['addr:housenumber'], t['addr:street']].filter(Boolean).join(' '), t['addr:district'] ?? t['addr:suburb'], t['addr:city']].filter(Boolean).join('، ');
}

/** One search box for places, addresses, coordinates, links from other apps and saved places. */
export function SearchBox({ onPick, placeholder, label, autoFocus, quick }: { onPick: (p: PointPick) => void; placeholder?: string; label?: string; autoFocus?: boolean; quick?: React.ReactNode }) {
  const [q, setQ] = useState(''), [res, setRes] = useState<Place[] | null>(null), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const places = useStore((s) => s.items.place), recent = useStore((s) => s.items.recent), me = useStore((s) => s.me), input = useRef<HTMLInputElement>(null);
  const t = q.trim(), coord = parseCoordinates(t), link = /^(https?:|geo:|seenroute:)/i.test(t);
  useEffect(() => {
    setErr(''); if (t.length < 2 || coord || link) { setRes(null); setBusy(false); return; }
    const c = new AbortController(); setBusy(true);
    const h = setTimeout(() => search(t, me?.point ?? get().view.center, c.signal).then((r) => { setRes(r); setBusy(false); }).catch((e) => { if ((e as Error).name !== 'AbortError') { setErr(errText(e)); setRes([]); setBusy(false); } }), 260);
    return () => { clearTimeout(h); c.abort(); };
  }, [t]);
  const done = (p: PointPick) => { setQ(''); input.current?.blur(); onPick(p); };
  const local = t.length > 1 ? places.filter((p) => p.name.includes(t)) : [];
  return (
    <div className="stack">
      <form className="search" role="search" onSubmit={(e) => { e.preventDefault(); if (coord) done({ point: coord }); else if (link) void openLink(t).then((ok) => { if (ok) setQ(''); else setErr(tx('هذا الرابط لا يحتوي على موقع معروف.', 'That link has no location in it.')); }); else if (res?.[0]) done({ point: [res[0].lon, res[0].lat], name: res[0].name }); }}>
        <SearchIcon size={20} /><input ref={input} className="input" type="text" enterKeyHint="search" autoComplete="off" autoFocus={autoFocus} value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder ?? tx('ابحث أو الصق رابطًا أو إحداثيات', 'Search, or paste a link or coordinates')} aria-label={label ?? tx('بحث عن وجهة', 'Search for a destination')} />
        {busy ? <span className="icon"><LoaderCircle size={20} /></span> : q && <button type="button" className="icon" onClick={() => setQ('')} aria-label={tx('مسح', 'Clear')}><X size={20} /></button>}
      </form>
      {coord && <div className="hit"><button className="row" onClick={() => done({ point: coord })}><MapPin size={20} /><span className="grow"><span className="t">{tx('إحداثيات', 'Coordinates')}</span><small className="ltr">{coord[1]}, {coord[0]}</small></span></button><button className="icon" onClick={() => set({ picked: { point: coord }, panel: 'point', sheet: 'half' })} aria-label={tx('تفاصيل النقطة', 'Point details')}><Info size={19} /></button></div>}
      {link && <button className="btn main" onClick={() => void openLink(t).then((ok) => { if (ok) setQ(''); else setErr(tx('هذا الرابط لا يحتوي على موقع معروف.', 'That link has no location in it.')); })}>{tx('افتح الموقع من الرابط', 'Open the location in this link')}</button>}
      {err && <div className="msg bad" role="alert">{err}</div>}
      {(local.length > 0 || (res && !err)) && (
        <div className="results" aria-live="polite">
          {local.map((p) => <button key={p.id} className="row" onClick={() => done(p)}><Star size={20} /><span className="grow t">{p.name}</span></button>)}
          {res?.map((r) => <div key={r.id} className="hit"><button className="row" onClick={() => done({ point: [r.lon, r.lat], name: r.name })}><MapPin size={20} /><span className="grow"><span className="t"><bdi>{r.name}</bdi></span><small>{[kindName(r.kind), placeDetail(r.detail)].filter(Boolean).join('، ')}</small></span><small>{me && dist(meters(me.point, [r.lon, r.lat]))}</small></button><button className="icon" onClick={() => set({ picked: { point: [r.lon, r.lat], name: r.name }, panel: 'point', sheet: 'half' })} aria-label={tx(`تفاصيل ${r.name}`, `Details of ${r.name}`)}><Info size={19} /></button></div>)}
          {res?.length === 0 && !local.length && <div className="msg">{tx('لا نتائج في بيانات الخريطة. جرّب اسمًا أقصر أو اضغط مطولًا على الموقع في الخريطة.', 'Nothing found in the map data. Try a shorter name, or long-press the spot on the map.')}</div>}
        </div>
      )}
      {!t && quick}
      {!t && (
        <div>
          {places.slice(0, 6).map((p) => <button key={p.id} className="row" onClick={() => done(p)}>{p.tag === 'home' ? <Home size={20} /> : p.tag === 'work' ? <Briefcase size={20} /> : <Star size={20} />}<span className="grow t"><bdi>{p.name}</bdi></span></button>)}
          {[...recent].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 5).map((p) => <button key={p.id} className="row" onClick={() => done(p)}><Clock size={20} /><span className="grow t"><bdi>{p.name}</bdi></span></button>)}
        </div>
      )}
    </div>
  );
}
