import { TRIAL } from '../trial/flag.ts';
import { ask } from './ask.ts';
import { saver } from '../trial/none.ts';
import { Download, Trash2, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { DEFAULT_PROFILES } from '@seen/core';
import { errText } from '../data/actions.ts';
import * as db from '../data/db.ts';
import { activeRoute, remove, save, setSettings, toast, tx, uid, useStore, type Region } from '../data/store.ts';
import { deleteAccount, deleteCloudData, exportAll, importAll, signIn, signOut, sync, wipeDevice } from '../data/sync.ts';
import { boxAround, downloadArea, MAX_OFFLINE_TILES, tilesFor } from '../map/tiles.ts';
import { map } from '../map/MapView.tsx';
import { platform } from '../platform/index.ts';
import { Body, bytes, day, Empty, Field, Head, Section, Seg, Switch } from './kit.tsx';

export function LayersPanel() {
  const st = useStore((s) => s.settings), maps = useStore((s) => s.config?.maps), has = (k: string) => maps?.some((m) => m.kind === k);
  return <><Head title={tx('الخريطة والطبقات', 'Map and layers')} back="more" /><Body>
    <Section title={tx('الخريطة', 'Map')}><Seg label={tx('الخريطة', 'Map')} value={st.basemap} onPick={(basemap) => setSettings({ basemap })} options={[{ v: 'vector', t: tx('شوارع', 'Streets') }, ...(has('satellite') ? [{ v: 'satellite' as const, t: tx('قمر صناعي', 'Satellite') }] : []), ...(has('terrain') ? [{ v: 'terrain' as const, t: tx('تضاريس', 'Terrain') }] : [])]} />{!has('satellite') && <small>{tx('لا يوجد مصدر صور فضائية مفعّل.', 'No satellite source is enabled.')}</small>}</Section>
    <Section title={tx('الإضاءة', 'Appearance')}><Seg label={tx('الإضاءة', 'Appearance')} value={st.theme} onPick={(theme) => setSettings({ theme })} options={[{ v: 'auto', t: tx('تلقائي', 'Auto') }, { v: 'light', t: tx('نهاري', 'Day') }, { v: 'dark', t: tx('ليلي', 'Night') }]} /></Section>
    <div><Switch label={tx('عرض ثلاثي الأبعاد', '3D view')} hint={tx('المباني تظهر مرتفعة فقط حيث يُسجل ارتفاعها.', 'Buildings rise only where a height is recorded.')} on={st.threeD} set={(threeD) => setSettings({ threeD })} /><Switch label={tx('بلاغات الطريق', 'Road reports')} hint={tx('الأحمر مؤكد، والرمادي غير مؤكد.', 'Red is confirmed, grey is unconfirmed.')} on={st.showReports} set={(showReports) => setSettings({ showReports })} /><Switch label={tx('الطرق التي استكشفتها', 'Explored roads')} on={st.showExplored} set={(showExplored) => setSettings({ showExplored })} /></div>
  </Body></>;
}

export function SettingsPanel() {
  const st = useStore((s) => s.settings), file = useRef<HTMLInputElement>(null), [voice, setVoice] = useState<boolean | null>(null);
  useEffect(() => { void platform.speech.available(st.lang).then(setVoice); }, [st.lang]);
  const [canSave, setCanSave] = useState(false); useEffect(() => { if (TRIAL) void saver().then((x) => setCanSave(!!x)); }, []);
  const out = async () => { if (TRIAL) { await (await saver())?.save({ filename: `seen-backup-${day(Date.now())}.json`, data: await exportAll() }).catch(() => {}); return; } const u = URL.createObjectURL(await exportAll()), a = document.createElement('a'); a.href = u; a.download = `seen-backup-${day(Date.now())}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(u), 5000); };
  return <><Head title={tx('الإعدادات والخصوصية', 'Settings and privacy')} back="more" /><Body>
    <Section title={tx('اللغة', 'Language')}><Seg label="Language" value={st.lang} onPick={(lang) => setSettings({ lang })} options={[{ v: 'ar', t: 'العربية' }, { v: 'en', t: 'English' }]} /></Section>
    <Section title={tx('الملاحة', 'Navigation')}><div><Switch label={tx('الإرشاد الصوتي', 'Voice guidance')} hint={voice === false ? tx('لا يوجد صوت عربي مثبت على هذا الجهاز.', 'No voice for this language is installed on this device.') : undefined} on={st.voice} set={(v) => setSettings({ voice: v })} />
      <Switch label={tx('الملاحة والشاشة مقفلة', 'Navigate with the screen off')} hint={platform.geo.backgroundSupported ? undefined : tx('المتصفح يوقف الموقع عند قفل الشاشة. متاح في تطبيق الجوال.', 'Browsers stop location when the screen locks. Available in the mobile app.')} disabled={!platform.geo.backgroundSupported} on={st.background} set={(background) => setSettings({ background })} /></div>
      <span>{tx('عند الخروج عن المسار', 'When you leave the route')}</span><Seg label={tx('عند الخروج عن المسار', 'When you leave the route')} value={st.reroute} onPick={(reroute) => setSettings({ reroute })} options={[{ v: 'ask', t: tx('اسألني', 'Ask me') }, { v: 'auto', t: tx('أعد الحساب', 'Reroute') }, { v: 'off', t: tx('لا تغيّر', 'Do nothing') }]} /></Section>
    <Section title={tx('الخصوصية', 'Privacy')}><div><Switch label={tx('احفظ سجل الرحلات والبحث', 'Keep trip and search history')} hint={tx('متوقف افتراضيًا. يبقى على هذا الجهاز ما لم تفعّل المزامنة.', 'Off by default. Stays on this device unless you turn on sync.')} on={st.history} set={(history) => setSettings({ history })} /></div><small>{TRIAL ? tx('في نسخة التجربة يُحسب المسار داخل متصفحك ولا تُرسل نقاطه إلى أي خادم.', 'In this trial, routes are calculated inside your browser and sent nowhere.') : tx('لحساب المسار تُرسل نقاط الرحلة إلى خادم سين دون هوية، ولا تُسجل.', 'To calculate a route, its points go to the SEEN server without identity and are not logged.')}</small></Section>
    <Section title={tx('النسخ الاحتياطي', 'Backup')}><div className="btns">{(!TRIAL || canSave) && <button className="btn" onClick={() => void out()}><Download size={18} />{tx('صدّر بياناتي', 'Export my data')}</button>}<button className="btn" onClick={() => file.current?.click()}><Upload size={18} />{tx('استورد نسخة', 'Import a backup')}</button></div><input ref={file} type="file" accept="application/json,.json" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) importAll(f).then((n) => toast(tx(`استُعيد ${n} عنصرًا.`, `${n} items restored.`))).catch(() => toast(tx('الملف ليس نسخة احتياطية صالحة من سين.', 'That file is not a valid SEEN backup.'), 'bad')); }} /></Section>
    <button className="btn danger" onClick={async () => { if (await ask(tx('حذف كل بياناتك من هذا الجهاز نهائيًا؟ يشمل الأماكن والمسارات والمركبات والخرائط المحملة.', 'Permanently delete everything on this device, including places, routes, vehicles and offline maps?'))) void wipeDevice(); }}><Trash2 size={18} />{tx('احذف كل بياناتي من الجهاز', 'Delete all my data here')}</button>
  </Body></>;
}

export function OfflinePanel() {
  const s = useStore((x) => x), [prog, setProg] = useState<[number, number] | null>(null), ctl = useRef<AbortController | null>(null), [use, setUse] = useState<{ usage?: number; quota?: number }>({}), r = activeRoute(s), [, tick] = useState(0), [fail, setFail] = useState('');
  const refresh = () => void navigator.storage?.estimate?.().then(setUse);
  useEffect(() => { refresh(); const f = () => tick((n) => n + 1); map?.on('moveend', f); return () => { map?.off('moveend', f); ctl.current?.abort(); }; }, []);
  const b = map?.getBounds(), view: Region['bbox'] | null = b ? [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()] : null, n = view && (view[2] - view[0]) * (view[3] - view[1]) < 40 ? tilesFor(view).length : Infinity;
  const get1 = async (box: Region['bbox'], name: string) => { ctl.current = new AbortController(); setFail(''); setProg([0, 1]); try { await navigator.storage?.persist?.(); const d = await downloadArea(box, (a, t) => setProg([a, t]), ctl.current.signal); save('region', { id: uid(), name, bbox: box, tiles: d.tiles, bytes: d.bytes, date: new Date().toISOString() }); toast(tx('المنطقة جاهزة دون إنترنت.', 'This area is ready offline.')); } catch (e) { if ((e as Error).name !== 'AbortError') setFail((e as Error).message === 'too_big' ? tx('المنطقة كبيرة. قرّب الخريطة أكثر.', 'Too large. Zoom in further.') : tx('تعذر إكمال التحميل. تحقق من الاتصال وأعد المحاولة؛ ما حُمّل لن يضيع.', 'The download could not finish. Check your connection and try again; what was downloaded is kept.')); } setProg(null); refresh(); };
  const drop = async (x: Region) => { const keep = new Set(s.items.region.filter((y) => y.id !== x.id).flatMap((y) => tilesFor(y.bbox))); await db.deleteTiles(tilesFor(x.bbox).filter((k) => !keep.has(k))); remove('region', x.id); refresh(); };
  return <><Head title={tx('دون إنترنت', 'Offline')} back="more" /><Body>
    <div className="wrap"><table className="tbl"><tbody><tr><th scope="row">{tx('الخرائط المحملة ومساراتك المحفوظة وتفضيلاتك', 'Downloaded maps, saved routes, preferences')}</th><td>{tx('تعمل', 'Work')}</td></tr><tr><th scope="row">{tx('الملاحة على مسار محفوظ', 'Navigating a saved route')}</th><td>{tx('تعمل', 'Works')}</td></tr><tr><th scope="row">{tx('حساب مسار جديد أو البحث', 'New routes and search')}</th><td className="unk">{tx('تحتاج اتصالًا', 'Need a connection')}</td></tr></tbody></table></div>
    <Section title={tx('حمّل منطقة', 'Download an area')}><small>{tx('حرّك الخريطة وقرّبها إلى المنطقة المطلوبة.', 'Move and zoom the map to the area you need.')}</small>
      {prog ? <><div className="bar" role="progressbar" aria-valuenow={Math.round((prog[0] / prog[1]) * 100)}><i style={{ width: `${(prog[0] / prog[1]) * 100}%`, background: 'var(--brand)' }} /></div><button className="btn" onClick={() => ctl.current?.abort()}>{tx('إيقاف', 'Stop')}</button></> : <div className="btns"><button className="btn main" disabled={!s.online || !view || n > MAX_OFFLINE_TILES} onClick={() => void get1(view!, tx(`منطقة ${s.items.region.length + 1}`, `Area ${s.items.region.length + 1}`))}><Download size={18} />{tx('حمّل المنطقة المعروضة', 'Download this view')}</button>{r && <button className="btn" disabled={!s.online} onClick={() => void get1(boxAround(r.points), tx('منطقة المسار', 'Route area'))}>{tx('منطقة مساري', 'My route area')}</button>}</div>}
      {fail && <div className="msg bad" role="alert">{fail}</div>}
      {n > MAX_OFFLINE_TILES && !prog && <small>{tx('المنطقة المعروضة أكبر من الحد. قرّب الخريطة.', 'This view is above the limit. Zoom in.')}</small>}</Section>
    <Section title={tx('المناطق المحملة', 'Downloaded areas')}>{s.items.region.length ? <div>{s.items.region.map((x) => <div className="row" key={x.id}><button className="grow btn ghost" style={{ justifyContent: 'start', padding: 0 }} onClick={() => map?.fitBounds([[x.bbox[0], x.bbox[1]], [x.bbox[2], x.bbox[3]]])}><span style={{ textAlign: 'start' }}>{x.name}<small>{bytes(x.bytes)}، {day(x.date)}</small></span></button><button className="icon" aria-label={tx('حذف', 'Delete')} onClick={() => void drop(x)}><Trash2 size={18} /></button></div>)}</div> : <Empty>{tx('لم تحمّل أي منطقة.', 'No areas downloaded.')}</Empty>}</Section>
    {use.usage !== undefined && <small>{tx('المستخدم من التخزين', 'Storage used')}: {bytes(use.usage)} {use.quota ? tx(`من ${bytes(use.quota)} متاحة`, `of ${bytes(use.quota)} available`) : ''}</small>}
  </Body></>;
}

export function AccountPanel() {
  const u = useStore((s) => s.user), st = useStore((s) => s.settings), on = useStore((s) => s.config?.features.accounts), [mode, setMode] = useState<'login' | 'register'>('login'), [email, setEmail] = useState(''), [pass, setPass] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [del, setDel] = useState(false);
  const go = async (f: () => Promise<unknown>) => { setBusy(true); setErr(''); try { await f(); } catch (e) { setErr(errText(e)); } setBusy(false); };
  if (!u) return <><Head title={tx('الحساب والمزامنة', 'Account and sync')} back="more" /><Body>
    <span>{tx('الحساب اختياري، والتطبيق يعمل كاملًا دونه. فائدته نقل بياناتك بين أجهزتك.', 'An account is optional; everything works without one. It moves your data between devices.')}</span>
    {on === false ? <Empty>{tx('الحسابات موقوفة من إدارة النظام.', 'Accounts are turned off by the administrator.')}</Empty> : <form className="stack" onSubmit={(e) => { e.preventDefault(); void go(() => signIn(mode, email, pass).then(() => setPass(''))); }}>
      <Seg label={tx('الحساب', 'Account')} value={mode} onPick={setMode} options={[{ v: 'login', t: tx('دخول', 'Sign in') }, { v: 'register', t: tx('حساب جديد', 'New account') }]} />
      <Field label={tx('البريد الإلكتروني', 'Email')}><input className="input" type="email" dir="ltr" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field><Field label={tx('كلمة المرور', 'Password')}><input className="input" type="password" dir="ltr" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={mode === 'register' ? 10 : 1} required value={pass} onChange={(e) => setPass(e.target.value)} /></Field>
      {err && <div className="msg bad" role="alert">{err}</div>}<button className="btn main" disabled={busy}>{mode === 'login' ? tx('ادخل', 'Sign in') : tx('أنشئ الحساب', 'Create account')}</button></form>}
  </Body></>;
  return <><Head title={tx('الحساب والمزامنة', 'Account and sync')} back="more" /><Body>
    <strong className="ltr">{u.email}</strong>
    <Switch label={tx('مزامنة تلقائية', 'Automatic sync')} hint={tx('الأماكن والمسارات والأنماط والمركبات والاستبعادات والتقييمات. الرحلات فقط إذا وافقت على السجل. الصور تبقى على الجهاز.', 'Places, routes, profiles, vehicles, exclusions and ratings. Trips only if you allowed history. Photos stay on the device.')} on={st.autoSync} set={(autoSync) => setSettings({ autoSync })} />
    <button className="btn" disabled={busy} onClick={() => void go(async () => { const r = await sync(); toast(tx(`أُرسل ${r.up} واستُلم ${r.down}.`, `${r.up} sent, ${r.down} received.`)); })}>{tx('زامن الآن', 'Sync now')}</button>
    {(u.role === 'admin' || u.role === 'reviewer') && <a className="btn" href="/admin.html">{tx('لوحة الإدارة', 'Admin panel')}</a>}
    <button className="btn" onClick={() => void go(signOut)}>{tx('خروج', 'Sign out')}</button>
    <button className="btn danger" onClick={async () => { if (await ask(tx('حذف بياناتك المتزامنة من الخادم؟ تبقى على هذا الجهاز.', 'Delete your synced data from the server? It stays on this device.'))) void go(async () => { await deleteCloudData(); setSettings({ autoSync: false }); toast(tx('حُذفت بيانات الخادم.', 'Server data deleted.')); }); }}>{tx('احذف بياناتي من الخادم', 'Delete my server data')}</button>
    {!del ? <button className="btn danger" onClick={() => setDel(true)}>{tx('احذف الحساب نهائيًا', 'Delete account')}</button> : <form className="stack" onSubmit={(e) => { e.preventDefault(); void go(() => deleteAccount(pass).then(() => { setPass(''); toast(tx('حُذف الحساب.', 'Account deleted.')); })); }}><Field label={tx('أكد بكلمة المرور', 'Confirm with your password')}><input className="input" type="password" dir="ltr" required value={pass} onChange={(e) => setPass(e.target.value)} /></Field><button className="btn danger" disabled={busy}>{tx('احذف الحساب وبياناته', 'Delete account and its data')}</button></form>}
    {err && <div className="msg bad" role="alert">{err}</div>}
  </Body></>;
}

interface Coverage { date: string; area: { ar: string; en: string }; rows: { ar: string; en: string; pct: number }[] }
export function AboutPanel() {
  const c = useStore((s) => s.config), [cov, setCov] = useState<Coverage | null>(null);
  useEffect(() => { void fetch('/coverage.json').then((r) => r.json()).then(setCov).catch(() => {}); }, []);
  return <><Head title={tx('المصادر والتراخيص', 'Sources and licences')} back="more" /><Body>
    <div><strong>{tx('سين | المسار', 'SEEN Route')}</strong><div>{tx('الطريق الذي يناسبك، وليس بالضرورة الطريق الأسرع.', 'The route that suits you, not necessarily the fastest.')}</div></div>
    {c?.engine && <div className="wrap"><table className="tbl"><tbody><tr><th scope="row">{tx('المحرك', 'Engine')}</th><td><bdi dir="ltr">{c.engine.engine}</bdi></td></tr><tr><th scope="row">{tx('تاريخ بيانات الخريطة', 'Map data date')}</th><td><bdi dir="ltr">{c.engine.dataDate.slice(0, 10)}</bdi></td></tr><tr><th scope="row">{tx('الأماكن', 'Places')}</th><td>{c.engine.places?.toLocaleString('en')}</td></tr></tbody></table></div>}
    {cov && <Section title={tx(`اكتمال بيانات ${cov.area.ar}`, `Data completeness, ${cov.area.en}`)}><div className="wrap"><table className="tbl"><tbody>{cov.rows.map((r) => <tr key={r.en}><th scope="row">{tx(r.ar, r.en)}</th><td>{r.pct < 0.1 && r.pct > 0 ? '<0.1' : r.pct.toFixed(1)}%</td></tr>)}</tbody></table></div><small>{tx('نسبة أطوال الطرق التي سُجلت لها هذه المعلومة.', 'Share of road length with this detail recorded.')} <span className="ltr">{cov.date}</span></small></Section>}
    <Section title={tx('التراخيص', 'Licences')}><div>{[...(c?.attributions ?? [{ name: 'OpenStreetMap', text: '© OpenStreetMap contributors', license: 'ODbL 1.0', url: 'https://www.openstreetmap.org/copyright' }]), { name: 'GraphHopper, MapLibre GL', text: 'Routing engine, map renderer', license: 'Apache-2.0, BSD-3-Clause' }, { name: 'Cairo', text: 'Typeface', license: 'SIL OFL 1.1' }, { name: 'Lucide', text: 'Icons', license: 'ISC' }].map((a) => <div className="row" key={a.name}><span className="grow"><span className="t ltr">{a.name}</span><small className="ltr">{a.text} — {a.license}</small></span>{'url' in a && a.url && <a className="btn" href={a.url} target="_blank" rel="noreferrer">{tx('اعرض', 'View')}</a>}</div>)}</div></Section>
    <small>{tx(`الأنماط الجاهزة: ${DEFAULT_PROFILES.length}. `, `Built-in profiles: ${DEFAULT_PROFILES.length}. `)}{tx('اتبع دائمًا اللوحات والأنظمة المرورية؛ الخريطة قد تختلف عن الواقع.', 'Always follow signs and traffic law; the map may differ from reality.')}</small>
  </Body></>;
}
