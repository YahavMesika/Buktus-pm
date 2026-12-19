import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, signInWithEmailAndPassword, sendPasswordResetEmail, signOut, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  getFirestore, collection, doc, onSnapshot, addDoc, setDoc, updateDoc, deleteDoc,
  serverTimestamp, writeBatch, query, orderBy, limit, where, getDocs
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { getMessaging, getToken, onMessage, isSupported } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging.js';
import { firebaseConfig, VAPID_KEY } from './firebase-config.js';
import { SEED_TEAM, SEED_PROJECTS, SEED_ITEMS, SEED_SUBS } from './seed.js';

const fb = initializeApp(firebaseConfig);
const auth = getAuth(fb);
const db = getFirestore(fb);

/* ---------- התראות לטלפון ---------- */
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const pushState = () => {
  if (!('Notification' in window) || !('serviceWorker' in navigator)) return isIOS && !standalone ? 'ios-home' : 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  if (Notification.permission === 'granted' && localStorage.getItem('pushToken')) return 'on';
  return 'off';
};
async function enablePush() {
  if (!VAPID_KEY) { toast('ההתראות עוד לא הוגדרו במערכת'); return; }
  if (!(await isSupported())) { toast(isIOS ? 'באייפון: קודם "הוסף למסך הבית", ופותחים את המערכת משם' : 'הדפדפן הזה לא תומך בהתראות'); return; }
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') { toast('ההתראות לא אושרו. אפשר לאשר בהגדרות הדפדפן'); render(); return; }
  const reg = await navigator.serviceWorker.register('firebase-messaging-sw.js');
  const token = await getToken(getMessaging(fb), { vapidKey: VAPID_KEY, serviceWorkerRegistration: reg });
  await setDoc(doc(db, 'tokens', token), { name: me(), email: S.user.email, at: serverTimestamp(), device: navigator.userAgent.slice(0, 120) });
  localStorage.setItem('pushToken', token);
  toast('ההתראות הופעלו בטלפון הזה 🔔'); render();
}
async function refreshPushName() {
  const t = localStorage.getItem('pushToken');
  if (t && Notification.permission === 'granted') await setDoc(doc(db, 'tokens', t), { name: me(), email: S.user.email }, { merge: true }).catch(() => {});
}
isSupported().then(ok => { if (ok) onMessage(getMessaging(fb), m => toast(((m.notification || {}).title || '') + ' · ' + ((m.notification || {}).body || ''))); }).catch(() => {});

/* ---------- constants ---------- */
const STATUS = { open: 'פתוח', progress: 'בתהליך', stuck: 'תקוע', done: 'בוצע' };
const KIND = { task: 'משימה', info: 'לידיעה', ongoing: 'שוטף' };
const SVG = d => `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  mine: SVG('<path d="M9 11l3 3 8-8"/><path d="M20 12v7a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h11"/>'),
  all: SVG('<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>'),
  projects: SVG('<path d="M3 21h18M5 21V8l7-5 7 5v13M9 21v-6h6v6"/>'),
  subs: SVG('<circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.5"/><path d="M3 20c.8-3 3-5 6-5s5.2 2 6 5M15 15c3 0 5 1.5 6 4"/>'),
  feed: SVG('<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10 21h4"/>'),
  meeting: SVG('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'),
  plus: '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>'
};
const STAGES = ['כתב כמויות', 'הופץ לקבלנים', 'התקבלו הצעות', 'תנאים סגורים', 'הסכם חתום'];
const stageName = s => (s < 0 ? 'טרם התחיל' : STAGES[s]);

/* ---------- state ---------- */
const S = {
  user: null, team: [], meta: {}, projects: [], items: [], subs: [], updates: [], meetings: [], tokens: [],
  itemsPub: [], itemsMine: [], mEdit: null, mDirty: false, autoSum: false, openMonths: new Set(),
  tab: localStorage.getItem('tab') || 'mine', view: localStorage.getItem('view') || '',
  fPerson: 'all', fShowDone: false, fSubOpen: true,
  meetingDate: new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10),
  loaded: { projects: false, items: false, itemsMine: false, subs: false, settings: false },
  denied: false, unsub: []
};
const lastSeen = () => Number(localStorage.getItem('seen') || 0);

/* ---------- helpers ---------- */
const $app = document.getElementById('app');
const $sheet = document.getElementById('sheet');
const $toast = document.getElementById('toast');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const fmtD = d => (d ? d.slice(8, 10) + '.' + d.slice(5, 7) : '—');
const ts = v => (v && v.toMillis ? v.toMillis() : 0);
const fmtAgo = ms => {
  if (!ms) return '';
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return 'עכשיו';
  if (m < 60) return `לפני ${m} דק׳`;
  const h = Math.round(m / 60);
  if (h < 24) return `לפני ${h} שע׳`;
  const d = new Date(ms);
  return `${d.getDate()}.${d.getMonth() + 1} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const me = () => {
  if (!S.user) return '';
  const m = S.team.find(t => (t.email || '').toLowerCase() === (S.user.email || '').toLowerCase());
  return m ? m.name : (S.user.displayName || S.user.email);
};
const projName = id => (S.projects.find(p => p.id === id) || {}).name || 'ללא פרויקט';
const isMine = owners => (owners || []).includes(me()) || (owners || []).includes('כולם');
const isLate = it => it.kind === 'task' && it.status !== 'done' && it.due && it.due < today();
let toastT;
function toast(msg) {
  $toast.textContent = msg; $toast.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { $toast.hidden = true; }, 3200);
}
function pill(it) {
  if (it.kind === 'task') return `<span class="pill ${it.status || 'open'}">${STATUS[it.status || 'open']}</span>`;
  return `<span class="pill ${it.kind}">${KIND[it.kind]}</span>`;
}
async function logUpdate(text, ref) {
  await addDoc(collection(db, 'updates'), { text, by: me(), at: serverTimestamp(), ref: ref || null });
}
function waLink(text, phone) { return 'https://wa.me/' + (phone || '') + '?text=' + encodeURIComponent(text); }
// מספר ישראלי בפורמט של וואטסאפ: 0521234567 ← 972521234567
const waPhone = p => { const d = String(p || '').replace(/\D/g, ''); return !d ? '' : d.startsWith('972') ? d : d.startsWith('0') ? '972' + d.slice(1) : d; };
const waTargets = owners => S.team.filter(t => t.phone && t.name !== me() && ((owners || []).includes(t.name) || (owners || []).includes('כולם')));
const waHint = owners => {
  if (waTargets(owners).length) return '';
  const all = (owners || []).includes('כולם');
  const noPhone = S.team.filter(t => t.name !== me() && !t.phone && (all || (owners || []).includes(t.name))).map(t => t.name);
  return noPhone.length ? `<div class="wahint">כדי לשלוח בוואטסאפ ל${esc(noPhone.join(', '))}, צריך להוסיף מספר טלפון במסך "צוות".</div>` : '';
};
// אחראי אחד: כפתור ישיר. כמה אחראים: בוחרים למי לשלוח, כי וואטסאפ פותח שיחה אחת בכל פעם
const waButtons = (owners, act) => {
  const ts = waTargets(owners);
  if (!ts.length) return '';
  if (ts.length === 1) return `<button class="btn wa" data-act="${act}" data-v="wa:${esc(ts[0].name)}">שמור ושלח ל${esc(ts[0].name)} בוואטסאפ</button>`;
  return `<div class="wapick"><div class="wal">למי לשלוח בוואטסאפ?</div>
    <div class="checks">${ts.map((t, i) => `<label><input type="radio" name="wato" value="${esc(t.name)}" ${i === 0 ? 'checked' : ''}> ${esc(t.name)}</label>`).join('')}</div>
    <button class="btn wa" data-act="${act}" data-v="wa:">שמור ושלח בוואטסאפ</button></div>`;
};
const waPicked = v => v.slice(3) || ((document.querySelector('input[name=wato]:checked') || {}).value || '');

/* ---------- auth & data ---------- */
// פעם אחת: לסמן את כל המשימות הישנות כ"כלליות", כדי שיופיעו לכולם גם אחרי החוקים החדשים
async function migratePrivate() {
  try {
    const all = await getDocs(collection(db, 'items'));
    const old = all.docs.filter(d => d.data().private === undefined);
    for (let i = 0; i < old.length; i += 400) {
      const b = writeBatch(db);
      old.slice(i, i + 400).forEach(d => b.update(d.ref, { private: false }));
      await b.commit();
    }
    if (old.length) console.log('migrated', old.length, 'items');
  } catch (e) { /* אחרי החוקים החדשים הקריאה הזו חסומה, וזה תקין */ }
}
onAuthStateChanged(auth, user => {
  S.unsub.forEach(u => u()); S.unsub = [];
  S.user = user; S.denied = false;
  if (!user) { renderLogin(); return; }
  Object.keys(S.loaded).forEach(k => { S.loaded[k] = false; });
  const onErr = e => { if (e.code === 'permission-denied') { S.denied = true; render(); } else console.error(e); };
  S.unsub.push(onSnapshot(collection(db, 'projects'), q => {
    S.projects = q.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
    S.loaded.projects = true; render();
  }, onErr));
  const mergeItems = () => {
    const map = new Map();
    [...S.itemsPub, ...S.itemsMine].forEach(i => map.set(i.id, i));
    S.items = [...map.values()];
  };
  S.unsub.push(onSnapshot(query(collection(db, 'items'), where('private', '==', false)), q => {
    S.itemsPub = q.docs.map(d => ({ id: d.id, ...d.data() }));
    mergeItems(); S.loaded.items = true; render();
  }, onErr));
  S.unsub.push(onSnapshot(query(collection(db, 'items'), where('ownerUid', '==', user.uid)), q => {
    S.itemsMine = q.docs.map(d => ({ id: d.id, ...d.data() }));
    mergeItems(); S.loaded.itemsMine = true; render();
  }, onErr));
  S.unsub.push(onSnapshot(collection(db, 'meetings'), q => {
    S.meetings = q.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (b.date || '').localeCompare(a.date || '') || ts(b.updatedAt) - ts(a.updatedAt));
    render();
  }, e => console.warn('meetings', e.code)));
  S.unsub.push(onSnapshot(collection(db, 'tokens'), q => {
    S.tokens = q.docs.map(d => ({ id: d.id, ...d.data() }));
  }, e => console.warn('tokens', e.code)));
  migratePrivate();
  S.unsub.push(onSnapshot(collection(db, 'subs'), q => {
    S.subs = q.docs.map(d => ({ id: d.id, ...d.data() }));
    S.loaded.subs = true; render();
  }, onErr));
  S.unsub.push(onSnapshot(doc(db, 'settings', 'main'), d => {
    const v = d.data() || {};
    S.team = v.team || []; S.meta = v;
    S.loaded.settings = true; render();
  }, onErr));
  S.unsub.push(onSnapshot(query(collection(db, 'updates'), orderBy('at', 'desc'), limit(150)), q => {
    S.updates = q.docs.map(d => ({ id: d.id, ...d.data() }));
    render();
  }, onErr));
});

function renderLogin(err, info) {
  const email = (document.getElementById('l-email') || {}).value || '';
  $app.innerHTML = `<form class="login" id="login-form">
    <div style="font-size:22px;font-weight:800">חברת הנדל"ן בוקטוס</div>
    <div class="sub" style="margin:0">ניהול פרויקטים, משימות וקבלני משנה</div>
    <label style="text-align:right">מייל<input type="email" id="l-email" autocomplete="username" dir="ltr" required value="${esc(email)}"></label>
    <label style="text-align:right">סיסמה<input type="password" id="l-pass" autocomplete="current-password" dir="ltr" required></label>
    <button class="btn" type="submit">כניסה</button>
    <button class="btn ghost sm" type="button" data-act="forgot">שכחתי סיסמה</button>
    ${err ? `<div class="err">${esc(err)}</div>` : ''}
    ${info ? `<div style="color:#166534;font-size:14px">${esc(info)}</div>` : ''}
  </form>`;
}
const AUTH_ERR = {
  'auth/invalid-credential': 'המייל או הסיסמה לא נכונים',
  'auth/wrong-password': 'המייל או הסיסמה לא נכונים',
  'auth/user-not-found': 'המייל או הסיסמה לא נכונים',
  'auth/invalid-email': 'כתובת המייל לא תקינה',
  'auth/too-many-requests': 'יותר מדי ניסיונות. נסו שוב בעוד כמה דקות',
  'auth/network-request-failed': 'אין חיבור לאינטרנט'
};
const authMsg = e => AUTH_ERR[e.code] || ('שגיאה: ' + (e.code || e.message));

/* ---------- main render ---------- */
function render(force) {
  if (!force && S.tab === 'meeting' && S.mEdit && document.getElementById('mtable')) return;
  if (!S.user) return renderLogin();
  if (S.denied) {
    $app.innerHTML = `<div class="login"><div style="font-weight:800;font-size:18px">אין הרשאה</div>
      <div class="sub" style="margin:0">החשבון ${esc(S.user.email)} לא ברשימת המורשים. צריך להוסיף אותו בהגדרות האבטחה של Firebase.</div>
      <button class="btn ghost" data-act="logout">התנתקות</button></div>`;
    return;
  }
  if (!Object.values(S.loaded).every(Boolean)) { $app.innerHTML = '<div class="splash">טוען…</div>'; return; }
  const mapped = S.team.some(t => (t.email || '').toLowerCase() === (S.user.email || '').toLowerCase());
  if (S.team.length && !mapped && !S.askedWho && $sheet.hidden) { S.askedWho = true; setTimeout(sheetWho, 0); }
  const newCount = S.updates.filter(u => ts(u.at) > lastSeen() && u.by !== me()).length;
  const tabs = [['mine', 'המשימות שלי'], ['all', 'כל המשימות'], ['projects', 'פרויקטים'], ['subs', 'קבלני משנה'], ['feed', 'עדכונים'], ['meeting', 'פגישות']];
  const body = S.projects.length === 0 ? viewEmpty()
    : S.tab === 'all' ? viewAll()
    : S.tab === 'projects' ? viewProjects()
    : S.tab === 'subs' ? viewSubs()
    : S.tab === 'feed' ? viewFeed()
    : S.tab === 'meeting' ? viewMeeting()
    : viewMine();
  const showFab = S.projects.length && S.tab !== 'meeting';
  const tabBtn = ([k, l]) => `<button data-act="tab" data-v="${k}" class="t-${k}" ${S.tab === k ? 'aria-current="page"' : ''}>${ICON[k]}<span>${l}</span>${k === 'feed' && newCount ? `<span class="badge">${newCount}</span>` : ''}</button>`;
  $app.innerHTML = `
  <header class="top">
    <div class="in">
      <div class="brandw">
        <div class="logo" aria-hidden="true">ב</div>
        <div>
          <div class="brand">בוקטוס <span>· ניהול פרויקטים</span></div>
          <div class="who"><span>${esc(me())}</span><button data-act="team">צוות</button><button data-act="logout">יציאה</button></div>
        </div>
      </div>
      <div class="ticons">
        <button class="ib wide" data-act="tab" data-v="meeting" ${S.tab === 'meeting' ? 'aria-current="page"' : ''}>${ICON.meeting}<span>פגישות</span></button>
        <button class="ib" data-act="tab" data-v="feed" aria-label="עדכונים${newCount ? `, ${newCount} חדשים` : ''}" ${S.tab === 'feed' ? 'aria-current="page"' : ''}>${ICON.feed}${newCount ? `<span class="badge">${newCount}</span>` : ''}</button>
      </div>
    </div>
    <nav class="tabs" aria-label="ניווט">
      ${tabs.slice(0, 2).map(tabBtn).join('')}
      ${showFab ? `<button class="navfab noprint" data-act="newItem" aria-label="משימה חדשה">${ICON.plus}</button>` : ''}
      ${tabs.slice(2).map(tabBtn).join('')}
    </nav>
  </header>
  <main>${body}</main>
  ${showFab ? `<button class="btn fab noprint" data-act="newItem">+ משימה חדשה</button>` : ''}`;
  if (S.tab === 'meeting' && S.mEdit) autosizeAll();
  if (!S.pushNameSynced && pushState() === 'on' && S.team.length) { S.pushNameSynced = true; refreshPushName(); }
}

function viewEmpty() {
  return `<div class="card" style="padding:22px;max-width:560px;margin:30px auto;display:flex;flex-direction:column;gap:12px">
    <h1>ברוכים הבאים</h1>
    <p class="sub" style="margin:0">המערכת עדיין ריקה. מתחילים בפתיחת פרויקט ראשון.</p>
    <button class="btn" data-act="newProject">+ פרויקט ראשון</button>
  </div>`;
}

/* ימים עד היעד: שדה מחושב */
function daysLeft(it) {
  if (!it.due) return null;
  const a = new Date(it.due + 'T00:00:00'), b = new Date(today() + 'T00:00:00');
  return Math.round((a - b) / 864e5);
}
function dueInfo(it) {
  const d = daysLeft(it);
  if (it.kind !== 'task') return { text: it.due ? fmtD(it.due) : '', cls: '' };
  if (it.status === 'done') return { text: it.due ? `יעד ${fmtD(it.due)}` : '', cls: 'ok' };
  if (d === null) return { text: 'ללא יעד', cls: 'none' };
  if (d < 0) return { text: `באיחור ${-d === 1 ? 'יום אחד' : -d + ' ימים'}`, cls: 'late' };
  if (d === 0) return { text: 'היום', cls: 'soon' };
  if (d === 1) return { text: 'מחר', cls: 'soon' };
  return { text: `בעוד ${d} ימים`, cls: d <= 3 ? 'soon' : 'far' };
}
const dueChip = it => { const x = dueInfo(it); return x.text ? `<span class="dchip ${x.cls}">${x.text}</span>` : ''; };
const bell = it => (it.remindAt && !it.reminderSent ? `<span class="bell" title="תזכורת: ${esc(fmtRemind(it.remindAt))}">🔔 ${esc(fmtRemind(it.remindAt))}</span>` : '');
function fmtRemind(v) { if (!v) return ''; const [d, t] = v.split('T'); return `${fmtD(d)} ${t || ''}`.trim(); }
const lastBy = it => (it.updatedBy ? `${esc(it.updatedBy)} · ${fmtAgo(ts(it.updatedAt))}` : '');

function taskCard(it, showProject = true) {
  return `<button class="task ${isLate(it) ? 'late' : ''}" data-act="openItem" data-id="${it.id}">
    <div class="h"><span>${showProject ? `<span class="proj">${esc(projName(it.projectId))}</span>` : ''}${it.urgent && it.status !== 'done' ? '<span class="urg">דחוף</span>' : ''}</span>${pill(it)}</div>
    <div class="t">${it.private ? '🔒 ' : ''}${esc(it.text)}</div>
    ${it.status === 'stuck' && it.stuckReason ? `<div class="why">סיבה: ${esc(it.stuckReason)}</div>` : ''}
    <div class="m"><span>אחריות: ${esc((it.owners || []).join(', ') || '—')}</span>${dueChip(it)}</div>
    ${it.note ? `<div class="note">${esc(it.note)}</div>` : ''}
    <div class="m"><span>${bell(it)}</span><span>${lastBy(it) ? 'עודכן: ' + lastBy(it) : ''}</span></div>
  </button>`;
}
const dueKey = it => (it.due ? daysLeft(it) : 99999);
const taskSort = (a, b) => (a.status === 'done') - (b.status === 'done') || (b.urgent ? 1 : 0) - (a.urgent ? 1 : 0) || dueKey(a) - dueKey(b);

function viewMine() {
  const mine = S.items.filter(it => it.kind === 'task' && (it.private ? it.ownerUid === S.user.uid : isMine(it.owners)));
  const open = mine.filter(it => it.status !== 'done').sort(taskSort);
  const weekAgo = Date.now() - 7 * 864e5;
  const done = mine.filter(it => it.status === 'done' && ts(it.doneAt) > weekAgo);
  const subs = S.subs.filter(s => isMine(s.owners) && (s.stage ?? -1) < 4);
  const week = open.filter(it => { const d = daysLeft(it); return d !== null && d >= 0 && d <= 7; });
  const ps = pushState();
  const banner = ps === 'on' || ps === 'unsupported' ? '' : `<div class="pushb">
    <span>🔔 ${ps === 'denied' ? 'ההתראות חסומות בטלפון הזה. אפשר לאשר אותן בהגדרות הדפדפן.' : ps === 'ios-home' ? 'כדי לקבל התראות באייפון: לחצו על כפתור השיתוף ב-Safari, "הוסף למסך הבית", ופתחו את המערכת מהאייקון.' : 'רוצה לקבל תזכורות ועדכונים לטלפון הזה?'}</span>
    ${ps === 'off' ? '<button class="btn sm" data-act="enablePush">הפעל התראות</button>' : ''}</div>`;
  return `${banner}
  <h1>שלום, ${esc(me())}</h1>
  <div class="kpis">
    <div class="kpi"><b>${open.length}</b><span>משימות פתוחות</span></div>
    <div class="kpi red"><b>${open.filter(isLate).length}</b><span>באיחור</span></div>
    <div class="kpi"><b>${week.length}</b><span>יעד השבוע</span></div>
    <div class="kpi green"><b>${done.length}</b><span>בוצעו השבוע</span></div>
  </div>
  <div class="list">${open.map(it => taskCard(it)).join('') || '<div class="empty card">אין משימות פתוחות. יפה!</div>'}</div>
  ${subs.length ? `<h2 style="margin:22px 0 10px">סגירות קבלני משנה שלי</h2><div class="list">${subs.map(s => `
    <button class="task" data-act="openSub" data-id="${s.id}">
      <div class="h"><span class="proj">${esc(projName(s.projectId))}</span><span class="pill progress">${stageName(s.stage ?? -1)}</span></div>
      <div class="t">${esc(s.trade)}${s.contractors ? ` · ${esc(s.contractors)}` : ''}</div>
      ${s.note ? `<div class="m"><span>${esc(s.note)}</span></div>` : ''}
    </button>`).join('')}</div>` : ''}
  ${done.length ? `<h2 style="margin:22px 0 10px">בוצעו השבוע</h2><div class="list">${done.map(it => taskCard(it)).join('')}</div>` : ''}`;
}

/* כל המשימות: טבלה או כרטיסים */
/* משימות שבוצעו: כרטיסייה לכל חודש, ובתוכה קבוצה לכל פרויקט */
const doneWhen = it => ts(it.doneAt) || ts(it.updatedAt) || 0;
const fmtDay = ms => { const d = new Date(ms); return `${d.getDate()}.${d.getMonth() + 1}`; };
function viewDoneGroups(list) {
  const groups = new Map();
  list.slice().sort((a, b) => doneWhen(b) - doneWhen(a)).forEach(it => {
    const ms = doneWhen(it), d = ms ? new Date(ms) : null;
    const key = d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` : 'none';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(it);
  });
  const pIndex = id => { const i = S.projects.findIndex(p => p.id === id); return i < 0 ? 9999 : i; };
  return `<p class="sub">לחצו על חודש כדי לראות מה בוצע בו, לפי פרויקטים.</p><div class="mgrps">${[...groups].map(([key, its]) => {
    const label = key === 'none' ? 'ללא תאריך' : `${HE_MONTHS[+key.slice(5) - 1]} ${key.slice(0, 4)}`;
    const byProj = new Map();
    its.forEach(it => { const k = S.projects.some(p => p.id === it.projectId) ? it.projectId : '_none'; if (!byProj.has(k)) byProj.set(k, []); byProj.get(k).push(it); });
    const keys = [...byProj.keys()].sort((a, b) => pIndex(a) - pIndex(b));
    return `<details class="mgrp" data-mkey="${key}" ${S.openMonths.has(key) ? 'open' : ''}>
      <summary><b>${label}</b><span>${its.length} משימות · ${byProj.size} ${byProj.size === 1 ? 'פרויקט' : 'פרויקטים'}</span></summary>
      ${keys.map(k => { const pits = byProj.get(k); return `<div class="pgrp">
        <div class="pgh">${esc(k === '_none' ? 'ללא פרויקט' : projName(k))}<span>${pits.length}</span></div>
        ${pits.map(it => `<button class="drow" data-act="openItem" data-id="${it.id}"><span class="t">✓ ${esc(it.text)}</span><span class="m">${esc((it.owners || []).join(', ') || '—')}${doneWhen(it) ? ` · ${fmtDay(doneWhen(it))}` : ''}</span></button>`).join('')}
      </div>`; }).join('')}
    </details>`;
  }).join('')}</div>`;
}

function viewAll() {
  const people = ['all', ...S.team.map(t => t.name)];
  const st = S.fStatus || 'active';
  let list = pubItems().filter(it => it.kind === 'task')
    .filter(it => S.fPerson === 'all' || (it.owners || []).includes(S.fPerson) || (it.owners || []).includes('כולם'))
    .filter(it => !S.fProject || it.projectId === S.fProject)
    .filter(it => st === 'all' ? true : st === 'active' ? it.status !== 'done' : st === 'late' ? isLate(it) : it.status === st)
    .sort(taskSort);
  const mode = S.view || (window.innerWidth < 760 ? 'cards' : 'table');
  const stOpts = [['active', 'פתוחות'], ['late', 'באיחור'], ['progress', 'בתהליך'], ['stuck', 'תקועות'], ['done', 'בוצעו'], ['all', 'הכול']];
  return `
  <div class="row"><h1 class="sp">כל המשימות</h1>
    <div class="seg2" role="group" aria-label="תצוגה"><button data-act="view" data-v="table" aria-pressed="${mode === 'table'}">טבלה</button><button data-act="view" data-v="cards" aria-pressed="${mode === 'cards'}">כרטיסים</button></div>
  </div>
  <div class="filters">
    <label>אחראי<select data-act="fPersonSel">${people.map(p => `<option value="${esc(p)}" ${S.fPerson === p ? 'selected' : ''}>${p === 'all' ? 'כולם' : esc(p)}</option>`).join('')}</select></label>
    <label>פרויקט<select data-act="fProjectSel"><option value="">כל הפרויקטים</option>${S.projects.filter(p => !p.archived).map(p => `<option value="${p.id}" ${S.fProject === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
  </div>
  <div class="chips">${stOpts.map(([k, l]) => `<button class="chip" data-act="fStatus" data-v="${k}" aria-pressed="${st === k}">${l}</button>`).join('')}<span class="cnt">${list.length} משימות</span></div>
  ${!list.length ? '<div class="empty card">אין משימות שמתאימות לסינון</div>'
    : st === 'done' ? viewDoneGroups(list)
    : mode === 'cards' ? `<div class="cgrid">${list.map(it => taskCard(it)).join('')}</div>`
    : `<div class="tbl"><table>
      <thead><tr><th>משימה</th><th>פרויקט</th><th>אחראי</th><th>סטטוס</th><th>יעד</th><th>עוד כמה ימים</th><th>עודכן</th></tr></thead>
      <tbody>${list.map(it => `<tr class="click ${isLate(it) ? 'late' : ''}" data-act="openItem" data-id="${it.id}">
        <td style="min-width:240px">${it.urgent && it.status !== 'done' ? '<span class="urg">דחוף</span> ' : ''}${esc(it.text)}${it.note ? `<div style="font-size:12px;color:#4B5563">${esc(it.note)}</div>` : ''}${it.status === 'stuck' && it.stuckReason ? `<div class="why">סיבה: ${esc(it.stuckReason)}</div>` : ''}${bell(it) ? `<div>${bell(it)}</div>` : ''}</td>
        <td>${esc(projName(it.projectId))}</td><td>${esc((it.owners || []).join(', ') || '—')}</td><td>${pill(it)}</td>
        <td>${fmtD(it.due)}</td><td>${dueChip(it)}</td><td style="font-size:12px;color:#4B5563">${lastBy(it)}</td></tr>`).join('')}</tbody>
    </table></div>`}`;
}

function projStats(pid) {
  const t = pubItems().filter(it => it.projectId === pid && it.kind === 'task');
  const done = t.filter(it => it.status === 'done').length;
  return { total: t.length, done, open: t.length - done, late: t.filter(isLate).length, stuck: t.filter(it => it.status === 'stuck').length, pct: t.length ? Math.round(done / t.length * 100) : 0 };
}

function viewProjects() {
  const people = ['all', ...S.team.map(t => t.name)];
  const match = it => (S.fPerson === 'all' || (it.owners || []).includes(S.fPerson)) && (S.fShowDone || it.status !== 'done');
  const act = S.projects.filter(p => !p.archived);
  const all = act.map(p => projStats(p.id)).reduce((a, s) => ({ open: a.open + s.open, done: a.done + s.done, late: a.late + s.late }), { open: 0, done: 0, late: 0 });
  return `
  <div class="row"><h1 class="sp">פרויקטים</h1><button class="btn ghost sm noprint" data-act="newProject">+ פרויקט</button></div>
  <div class="kpis">
    <div class="kpi"><b>${act.length}</b><span>פרויקטים פעילים</span></div>
    <div class="kpi"><b>${all.open}</b><span>משימות פתוחות</span></div>
    <div class="kpi green"><b>${all.done}</b><span>משימות שבוצעו</span></div>
    <div class="kpi red"><b>${all.late}</b><span>באיחור</span></div>
  </div>
  <div class="chips">
    ${people.map(p => `<button class="chip" data-act="fPerson" data-v="${esc(p)}" aria-pressed="${S.fPerson === p}">${p === 'all' ? 'כולם' : esc(p)}</button>`).join('')}
    <button class="chip" data-act="fDone" aria-pressed="${S.fShowDone}">הצג גם מה שבוצע</button>
  </div>
  <div class="pgrid">${act.map(p => {
    const its = pubItems().filter(it => it.projectId === p.id && match(it))
      .sort((a, b) => ({ task: 0, ongoing: 1, info: 2 }[a.kind] - { task: 0, ongoing: 1, info: 2 }[b.kind]) || taskSort(a, b));
    const openSubs = S.subs.filter(s => s.projectId === p.id && (s.stage ?? -1) < 4).length;
    const s = projStats(p.id);
    return `<section class="pcard">
      <div class="ph"><h3>${esc(p.name)}</h3><div class="row">
        ${openSubs ? `<button class="btn ghost sm" data-act="goSubs" data-v="${p.id}">${openSubs} סגירות קבלנים</button>` : ''}
        <button class="btn ghost sm" data-act="newItem" data-v="${p.id}" aria-label="משימה חדשה ב${esc(p.name)}">+</button>
        <button class="btn ghost sm" data-act="editProject" data-id="${p.id}" aria-label="עריכת פרויקט">✎</button>
      </div></div>
      <div class="pk">
        <div><b>${s.open}</b><span>פתוחות</span></div>
        <div class="green"><b>${s.done}</b><span>בוצעו</span></div>
        <div class="red"><b>${s.late}</b><span>באיחור</span></div>
        <div><b>${s.stuck}</b><span>תקועות</span></div>
      </div>
      <div class="bar" role="img" aria-label="${s.pct}% מהמשימות בוצעו"><i style="width:${s.pct}%"></i></div>
      <div class="barl">${s.total ? `${s.done} מתוך ${s.total} משימות בוצעו · ${s.pct}%` : 'אין משימות עדיין'}</div>
      ${its.map(it => `<button class="prow" data-act="openItem" data-id="${it.id}">
        <div><div class="t">${it.urgent && it.status !== 'done' ? '<span class="urg">דחוף</span> ' : ''}${esc(it.text)}</div>
        <div class="m">${esc((it.owners || []).join(', ') || '')} ${dueChip(it)} ${bell(it)}${it.note ? ` · ${esc(it.note)}` : ''}</div>${it.status === 'stuck' && it.stuckReason ? `<div class="why">סיבה: ${esc(it.stuckReason)}</div>` : ''}</div>
        ${pill(it)}</button>`).join('') || '<div class="empty">אין פריטים</div>'}
    </section>`;
  }).join('')}</div>`;
}

function stepsHtml(stage) {
  return `<div class="steps ${stage === 4 ? 'full' : ''}" aria-hidden="true">${STAGES.map((_, i) => `<i class="${i <= stage ? 'on' : ''}"></i>`).join('')}</div>`;
}
function viewSubs() {
  const rows = S.subs.filter(s => !S.fSubOpen || (s.stage ?? -1) < 4)
    .filter(s => !S.fSubProject || s.projectId === S.fSubProject)
    .sort((a, b) => (S.projects.findIndex(p => p.id === a.projectId) - S.projects.findIndex(p => p.id === b.projectId)) || (a.stage ?? -1) - (b.stage ?? -1));
  return `
  <div class="row"><h1 class="sp">קבלני משנה</h1><button class="btn ghost sm" data-act="newSub">+ סגירה חדשה</button></div>
  <div class="chips">
    <button class="chip" data-act="fSubProject" data-v="" aria-pressed="${!S.fSubProject}">כל הפרויקטים</button>
    ${S.projects.filter(p => !p.archived && S.subs.some(s => s.projectId === p.id)).map(p => `<button class="chip" data-act="fSubProject" data-v="${p.id}" aria-pressed="${S.fSubProject === p.id}">${esc(p.name)}</button>`).join('')}
    <button class="chip" data-act="fSubOpen" aria-pressed="${!S.fSubOpen}">הצג גם חתומים</button>
  </div>
  <div class="legend">${STAGES.map((s, i) => `<span>${i + 1}. ${s}</span>`).join('')}</div>
  <div class="tbl"><table>
    <thead><tr><th>פרויקט</th><th>מקצוע</th><th>קבלן / מי קיבל הצעה</th><th>שלב</th><th>מחיר</th><th>אחריות</th><th>הערה</th></tr></thead>
    <tbody>${rows.map(s => `<tr class="click" data-act="openSub" data-id="${s.id}">
      <td><b>${esc(projName(s.projectId))}</b></td><td>${esc(s.trade)}</td><td>${esc(s.contractors || '—')}</td>
      <td>${stepsHtml(s.stage ?? -1)}<span style="font-size:12px">${stageName(s.stage ?? -1)}</span></td>
      <td>${esc(s.price || '')}</td><td>${esc((s.owners || []).join(', '))}</td><td style="color:#4B5563">${esc(s.note || '')}</td>
    </tr>`).join('') || '<tr><td colspan="7" class="empty">אין סגירות פתוחות</td></tr>'}</tbody>
  </table></div>`;
}

function viewFeed() {
  const seen = lastSeen();
  setTimeout(() => localStorage.setItem('seen', String(Date.now())), 1500);
  return `<h1>עדכונים</h1><p class="sub">כל מה שעודכן במערכת, מהחדש לישן</p>
  <div class="feed">${S.updates.map(u => `<div class="fi ${ts(u.at) > seen && u.by !== me() ? 'new' : ''}">
    <div>${esc(u.text)}</div><div class="w">${esc(u.by)} · ${fmtAgo(ts(u.at))}</div></div>`).join('') || '<div class="empty card">עוד אין עדכונים</div>'}</div>`;
}

/* ---------- פגישות: יצירה, עריכה והיסטוריה ---------- */
const COMPANY = () => S.meta.companyName || 'חברת הנדל"ן בוקטוס';
const M_STATUS = ['', 'פתוח', 'בתהליך', 'תקוע', 'בוצע', 'לידיעה', 'שוטף', 'דחוף'];
const emptyRow = () => ({ topic: '', owner: '', due1: '', due2: '', status: '' });
const fmtD0 = d => (d ? fmtD(d) : '');
const fmtFull = d => (d ? d.split('-').reverse().join('/') : '');
const pubItems = () => S.items.filter(i => !i.private);

function newSections(mode) {
  const act = S.projects.filter(p => !p.archived);
  if (mode === 'copy' && S.meetings[0]) {
    const prev = JSON.parse(JSON.stringify(S.meetings[0].sections || []));
    const keep = r => r.status !== 'בוצע' && (r.topic || '').trim();
    const secs = prev.map(s => ({ ...s, rows: (s.rows || []).filter(keep), subs: (s.subs || []).filter(keep) }));
    act.forEach(p => { if (!secs.some(s => s.projectId === p.id || s.name === p.name)) secs.push({ name: p.name, projectId: p.id, rows: [emptyRow()], subs: [] }); });
    secs.forEach(s => { if (!s.rows.length) s.rows.push(emptyRow()); });
    return secs;
  }
  if (mode === 'system') {
    return act.map(p => ({
      name: p.name, projectId: p.id,
      rows: pubItems().filter(i => i.projectId === p.id && i.status !== 'done').map(i => linkRow(i, {
        topic: i.text,
        owner: (i.owners || []).join(', '),
        due1: i.kind === 'ongoing' ? 'שוטף' : i.kind === 'info' ? 'לידיעה' : fmtD0(i.dueOrig),
        due2: i.kind === 'task' && i.due && i.due !== i.dueOrig ? fmtD0(i.due) : '',
        status: i.kind === 'task' ? (i.urgent ? 'דחוף' : STATUS[i.status || 'open']) : KIND[i.kind]
      })).concat([emptyRow()]),
      subs: S.subs.filter(s => s.projectId === p.id && (s.stage ?? -1) < 4).map(s => ({
        topic: s.trade + (s.contractors ? ' – ' + s.contractors : '') + (s.note ? ' – ' + s.note : '') + (s.price ? ` (${s.price})` : ''),
        owner: (s.owners || []).join(', '), due1: '', due2: '', status: stageName(s.stage ?? -1), noSync: true
      }))
    }));
  }
  return act.map(p => ({ name: p.name, projectId: p.id, rows: [emptyRow(), emptyRow()], subs: [emptyRow()] }));
}

/* ---------- חיבור בין שורות הפגישה למשימות ---------- */
const rowKey = r => JSON.stringify([r.topic || '', r.owner || '', r.due1 || '', r.due2 || '', r.status || '']);
function linkRow(item, row) { row.itemId = item.id; row.sync = rowKey(row); return row; }
const ST_FROM = { 'פתוח': 'open', 'בתהליך': 'progress', 'תקוע': 'stuck', 'בוצע': 'done', 'דחוף': 'open', '': 'open' };
// "24.11" / "24/11/26" ← תאריך מלא, לפי השנה של הפגישה
function parseDue(txt, meetingDate) {
  const m = String(txt || '').match(/(\d{1,2})[./-](\d{1,2})(?:[./-](\d{2,4}))?/);
  if (!m) return '';
  const base = new Date((meetingDate || today()) + 'T00:00:00');
  let y = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : base.getFullYear();
  const d = new Date(y, +m[2] - 1, +m[1]);
  if (!m[3] && d < new Date(base.getTime() - 120 * 864e5)) d.setFullYear(y + 1);
  if (isNaN(d)) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function ownersFrom(txt) {
  const t = String(txt || '');
  const names = S.team.map(x => x.name).filter(n => n && t.includes(n));
  if (/כולם/.test(t)) names.push('כולם');
  return [...new Set(names)];
}
const rowSyncable = r => !r.noSync && (r.topic || '').trim() && (ownersFrom(r.owner).length || r.itemId);
const pendingRows = m => (m.sections || []).flatMap(s => [...(s.rows || []), ...(s.subs || [])]).filter(r => rowSyncable(r) && r.sync !== rowKey(r));
function secProject(sec) {
  if (sec.projectId && S.projects.some(p => p.id === sec.projectId)) return sec.projectId;
  const byName = S.projects.find(p => p.name === sec.name);
  return byName ? byName.id : (S.projects.find(p => p.id === 'general') || S.projects[0] || {}).id;
}
// מעדכן במערכת את כל השורות שהשתנו מאז הפעם האחרונה. מחזיר כמה משימות נוצרו/עודכנו
async function syncMeetingTasks() {
  const m = S.mEdit; if (!m) return { created: 0, updated: 0 };
  let created = 0, updated = 0; const newOnes = [];
  for (const sec of m.sections || []) {
    const projectId = secProject(sec);
    for (const k of ['rows', 'subs']) for (const r of sec[k] || []) {
      if (!rowSyncable(r) || r.sync === rowKey(r)) continue;
      const owners = ownersFrom(r.owner);
      const st = (r.status || '').trim();
      const kind = st === 'לידיעה' ? 'info' : st === 'שוטף' ? 'ongoing' : 'task';
      const due1 = parseDue(r.due1, m.date), due2 = parseDue(r.due2, m.date);
      const text = (k === 'subs' ? 'קבלני משנה: ' : '') + r.topic.trim();
      const data = { text, projectId, owners, kind, urgent: st === 'דחוף', due: due2 || due1, updatedAt: serverTimestamp(), updatedBy: me(), fromMeeting: m.id };
      if (kind === 'task' && ST_FROM[st] !== undefined) data.status = ST_FROM[st];
      if (data.status === 'stuck') data.stuckReason = 'נקבע בפגישה';
      if (data.status === 'done') { const prev = r.itemId && S.items.find(i => i.id === r.itemId); if (!prev || prev.status !== 'done') data.doneAt = serverTimestamp(); }
      // שורה שעדיין לא מקושרת: אולי כבר יש משימה זהה בפרויקט
      // (גם שורות מפגישות שנבנו מהמשימות לפני העדכון, שבהן נוספה ההערה לנושא)
      if (!r.itemId) {
        const same = pubItems().find(i => i.projectId === projectId && (i.text.trim() === text || text.startsWith(i.text.trim() + ' – ') || text.startsWith(i.text.trim() + ' (')));
        if (same) { r.itemId = same.id; data.text = same.text; }
      }
      const exists = r.itemId && S.items.some(i => i.id === r.itemId);
      if (exists) { await updateDoc(doc(db, 'items', r.itemId), data); updated++; }
      else {
        const ref = doc(collection(db, 'items'));
        await setDoc(ref, { ...data, status: data.status || 'open', dueOrig: due1 || due2, note: '', private: false, ownerUid: S.user.uid, createdBy: me(), createdAt: serverTimestamp() });
        r.itemId = ref.id; created++; newOnes.push(`${text}${owners.length ? ` (${owners.join(', ')})` : ''}`);
      }
      r.sync = rowKey(r);
    }
  }
  if (created || updated) {
    S.mDirty = true; await mSave();
    if (newOnes.length) await logUpdate(`מהפגישה של ${fmtFull(m.date)} ${newOnes.length === 1 ? 'נוספה משימה' : `נוספו ${newOnes.length} משימות`}: ${newOnes.slice(0, 5).join(' · ')}${newOnes.length > 5 ? ' ועוד…' : ''}`);
  }
  return { created, updated };
}
// מה שעודכן מהשטח מופיע בחזרה בטבלת הפגישה
function pullFromTasks(m) {
  for (const sec of m.sections || []) for (const k of ['rows', 'subs']) for (const r of sec[k] || []) {
    if (!r.itemId || r.noSync) continue;
    const it = S.items.find(i => i.id === r.itemId); if (!it) continue;
    if (r.sync !== rowKey(r)) continue; // יש שינוי בפגישה שעוד לא נשלח: לא דורסים אותו
    if (it.kind === 'task') r.status = it.urgent && it.status !== 'done' ? 'דחוף' : STATUS[it.status || 'open'];
    if (it.kind === 'task' && it.due && it.due !== it.dueOrig) r.due2 = fmtD0(it.due);
    r.owner = (it.owners || []).join(', ') || r.owner;
    r.sync = rowKey(r);
  }
}

function viewMeeting() {
  if (S.mEdit) return viewMeetingEdit();
  if (S.autoSum) return viewAutoSummary();
  return `
  <div class="row" style="margin-bottom:12px"><h1 class="sp">פגישות</h1>
    <button class="btn ghost" data-act="autoSum">תמונת מצב מהמשימות</button>
    <button class="btn" data-act="newMeeting">+ פגישה חדשה</button></div>
  <p class="sub">כל פגישה נשמרת כאן, באותו מבנה של סיכום הפגישה שלכם. לוחצים על פגישה כדי לראות או לערוך אותה.</p>
  <div class="list">${S.meetings.map(m => {
    const count = (m.sections || []).reduce((a, s) => a + [...(s.rows || []), ...(s.subs || [])].filter(r => (r.topic || '').trim()).length, 0);
    return `<button class="task" data-act="openMeeting" data-id="${m.id}">
      <div class="h"><b style="font-size:16px">פגישה שבועית ${fmtFull(m.date)}</b><span class="pill open">${count} נושאים</span></div>
      <div class="m"><span>נוכחים: ${esc(m.attendees || '—')}</span><span>${m.updatedBy ? `עודכן: ${esc(m.updatedBy)} · ${fmtAgo(ts(m.updatedAt))}` : ''}</span></div>
    </button>`;
  }).join('') || '<div class="empty card">עוד אין פגישות שמורות. לחצו "פגישה חדשה" כדי להתחיל.</div>'}</div>`;
}

function renumber() {
  let n = 0;
  document.querySelectorAll('#mtable tr[data-row]').forEach(tr => {
    const t = tr.querySelector('textarea'); const c = tr.querySelector('td.num');
    if (c) c.textContent = t && t.value.trim() ? ++n : '';
  });
}
function mRow(i, k, j, r, n) {
  const f = (name, w) => `<input type="text" ${name.startsWith('due') ? 'data-dp="text" inputmode="none" ' : ''}data-m="cell" data-s="${i}" data-k="${k}" data-r="${j}" data-f="${name}" value="${esc(r[name] || '')}" aria-label="${w}">`;
  return `<tr class="${(r.topic || '').trim() ? '' : 'emptyrow'}" data-row="${i}-${k}-${j}">
    <td class="num">${(r.topic || '').trim() ? n : ''}${r.itemId && !r.noSync ? '<span class="lnk" title="מקושר למשימה במערכת">↗</span>' : ''}</td>
    <td class="c-topic" data-l="נושא"><textarea rows="1" data-m="cell" data-s="${i}" data-k="${k}" data-r="${j}" data-f="topic" aria-label="נושא">${esc(r.topic || '')}</textarea></td>
    <td data-l="אחריות">${f('owner', 'אחריות')}</td><td data-l="יעד מקורי">${f('due1', 'יעד מקורי')}</td><td data-l="יעד עדכני">${f('due2', 'יעד עדכני')}</td>
    <td data-l="סטטוס"><select data-m="cell" data-s="${i}" data-k="${k}" data-r="${j}" data-f="status" aria-label="סטטוס">${(M_STATUS.includes(r.status || '') ? M_STATUS : [...M_STATUS, r.status]).map(s => `<option ${s === (r.status || '') ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></td>
    <td class="noprint c-del"><button class="rx" data-act="mDelRow" data-v="${i}-${k}-${j}" aria-label="מחיקת שורה">×</button></td>
  </tr>`;
}

const syncLabel = m => { const n = pendingRows(m).length; return n ? `שלח ${n} משימות לאחראים` : 'המשימות מעודכנות ✓'; };
function refreshSyncBtn() { const b = document.getElementById('msync'); if (b && S.mEdit) b.textContent = syncLabel(S.mEdit); }
function viewMeetingEdit() {
  const m = S.mEdit; let n = 0;
  const body = (m.sections || []).map((s, i) => `
    <tr class="sec"><td colspan="6"><input type="text" class="secname" data-m="sec" data-s="${i}" value="${esc(s.name)}" aria-label="שם הסעיף"></td>
      <td class="noprint"><button class="rx" data-act="mDelSec" data-v="${i}" aria-label="מחיקת סעיף">×</button></td></tr>
    ${(s.rows || []).map((r, j) => mRow(i, 'rows', j, r, (r.topic || '').trim() ? ++n : 0)).join('')}
    <tr class="noprint addr"><td></td><td colspan="6"><button class="btn ghost sm" data-act="mAddRow" data-v="${i}-rows">+ שורה</button>
      ${(s.subs || []).length ? '' : `<button class="btn ghost sm" data-act="mAddRow" data-v="${i}-subs">+ קבלני משנה</button>`}</td></tr>
    ${(s.subs || []).length ? `<tr class="sub ${s.subs.some(r => (r.topic || '').trim()) ? '' : 'emptyrow'}"><td></td><td colspan="5">קבלני משנה</td><td class="noprint"></td></tr>
      ${s.subs.map((r, j) => mRow(i, 'subs', j, r, (r.topic || '').trim() ? ++n : 0)).join('')}
      <tr class="noprint addr"><td></td><td colspan="6"><button class="btn ghost sm" data-act="mAddRow" data-v="${i}-subs">+ שורת קבלן</button></td></tr>` : ''}
  `).join('');
  return `
  <div class="row noprint" style="margin-bottom:12px">
    <button class="btn ghost sm" data-act="mBack">→ כל הפגישות</button>
    <span class="sp"></span><span id="mstate" class="mstate">${S.mDirty ? 'שומר…' : 'נשמר ✓'}</span>
    <button class="btn green" data-act="mSync" id="msync">${syncLabel(m)}</button>
    <label style="flex-direction:row;align-items:center;gap:8px">תאריך ${dateField('', m.date, 'data-m="date"')}</label>
    <button class="btn" data-act="print">הדפסה / PDF</button>
    <button class="btn danger sm" data-act="mDelete">מחיקת הפגישה</button>
  </div>
  <div class="mtitle">פגישה שבועית – ${esc(COMPANY())} ${fmtFull(m.date)}</div>
  <div class="matt">נוכחים: <input type="text" data-m="att" value="${esc(m.attendees || '')}" aria-label="נוכחים"></div>
  <div style="overflow-x:auto"><table class="mt edit" id="mtable">
    <thead><tr><th style="width:36px">מס</th><th>נושא</th><th style="width:120px">אחריות</th><th style="width:90px">יעד מקורי</th><th style="width:90px">יעד עדכני</th><th style="width:118px">סטטוס</th><th class="noprint" style="width:34px"></th></tr></thead>
    <tbody>${body}</tbody>
  </table></div>
  <div class="row noprint" style="margin-top:10px"><button class="btn ghost sm" data-act="mAddSec">+ סעיף חדש (פרויקט או נושא)</button></div>
  <p class="sub noprint" style="margin-top:12px">השינויים נשמרים לבד תוך שנייה. שורות ריקות לא מודפסות. כל שורה עם נושא ואחראי מהצוות הופכת למשימה אצל האחראי (↗), כשלוחצים "שלח משימות" או כשיוצאים מהפגישה. מה שמתעדכן במשימות מהשטח מופיע כאן בחזרה.</p>`;
}

function autosizeAll() { document.querySelectorAll('#mtable textarea').forEach(autosize); }
function autosize(t) { t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px'; }
let mTimer;
function setMState(t) { const e = document.getElementById('mstate'); if (e) e.textContent = t; }
function mSchedule() { S.mDirty = true; setMState('שומר…'); clearTimeout(mTimer); mTimer = setTimeout(() => mSave().catch(e => { console.error(e); setMState('השמירה נכשלה'); }), 1000); }
async function mSave() {
  const m = S.mEdit; clearTimeout(mTimer);
  if (!m || !S.mDirty) return;
  S.mDirty = false;
  await setDoc(doc(db, 'meetings', m.id), { date: m.date, attendees: m.attendees || '', sections: m.sections, createdBy: m.createdBy || me(), updatedAt: serverTimestamp(), updatedBy: me() }, { merge: true });
  setMState('נשמר ✓');
}
function onMeetingInput(t) {
  const m = S.mEdit; if (!m) return;
  const kind = t.dataset.m;
  if (kind === 'date') { m.date = t.value; const h = document.querySelector('.mtitle'); if (h) h.textContent = `פגישה שבועית – ${COMPANY()} ${fmtFull(m.date)}`; }
  else if (kind === 'att') m.attendees = t.value;
  else if (kind === 'sec') m.sections[+t.dataset.s].name = t.value;
  else if (kind === 'cell') {
    const row = m.sections[+t.dataset.s][t.dataset.k][+t.dataset.r];
    row[t.dataset.f] = t.value;
    if (t.tagName === 'TEXTAREA') autosize(t);
    if (t.dataset.f === 'topic') { t.closest('tr').classList.toggle('emptyrow', !t.value.trim()); renumber(); }
  }
  mSchedule(); refreshSyncBtn();
}

function sheetNewMeeting() {
  const prev = S.meetings[0];
  openSheet(`${head('פגישה חדשה')}
    <label>תאריך${dateField('nm-date', today())}</label>
    <label>נוכחים<input type="text" id="nm-att" value="${esc(prev ? prev.attendees || '' : S.team.map(t => t.name).join(', '))}"></label>
    <div style="font-size:13px;color:#4B5563">איך להתחיל?</div>
    <div class="checks" style="flex-direction:column;align-items:stretch">
      <label><input type="radio" name="nm-mode" value="empty" checked> טבלה ריקה, באותו מבנה (סעיף לכל פרויקט)</label>
      ${prev ? `<label><input type="radio" name="nm-mode" value="copy"> להעתיק את הנושאים הפתוחים מהפגישה של ${fmtFull(prev.date)}</label>` : ''}
      <label><input type="radio" name="nm-mode" value="system"> למלא מהמשימות הפתוחות במערכת</label>
    </div>
    <button class="btn" data-act="createMeeting">יצירת הפגישה</button>`);
}

function viewAutoSummary() {
  const since = ts(S.meta.lastMeetingAt);
  const show = it => it.status !== 'done' || ts(it.doneAt) > since;
  let n = 0;
  const rowsFor = list => list.map(it => `<tr><td>${++n}</td><td>${it.urgent && it.status !== 'done' ? '<b>דחוף! </b>' : ''}${esc(it.text)}${it.note ? `<br><span style="color:#475569">${esc(it.note)}</span>` : ''}${it.status === 'stuck' && it.stuckReason ? `<br><span style="color:#9A3412">סיבה: ${esc(it.stuckReason)}</span>` : ''}</td>
    <td>${esc((it.owners || []).join(', ') || (it.kind === 'info' ? 'לידיעה' : ''))}</td><td>${it.kind === 'ongoing' ? 'שוטף' : fmtD(it.dueOrig || '')}</td>
    <td>${it.kind === 'task' && it.due !== it.dueOrig ? fmtD(it.due) : ''}</td><td>${it.kind === 'task' ? STATUS[it.status || 'open'] : KIND[it.kind]}</td></tr>`).join('');
  const sections = S.projects.filter(p => !p.archived).map(p => {
    const its = pubItems().filter(it => it.projectId === p.id && show(it));
    const subs = S.subs.filter(s => s.projectId === p.id && ((s.stage ?? -1) < 4 || ts(s.updatedAt) > since));
    if (!its.length && !subs.length) return '';
    return `<tr class="sec"><td colspan="6">${esc(p.name)}</td></tr>${rowsFor(its)}
      ${subs.length ? `<tr class="sub"><td></td><td colspan="5">קבלני משנה</td></tr>${subs.map(s => `<tr><td>${++n}</td><td>${esc(s.trade)}${s.contractors ? ` – ${esc(s.contractors)}` : ''}${s.note ? ` – ${esc(s.note)}` : ''}${s.price ? ` (${esc(s.price)})` : ''}</td><td>${esc((s.owners || []).join(', '))}</td><td></td><td></td><td>${stageName(s.stage ?? -1)}</td></tr>`).join('')}` : ''}`;
  }).join('');
  const [y, m, d] = S.meetingDate.split('-');
  return `
  <div class="row noprint" style="margin-bottom:12px">
    <button class="btn ghost sm" data-act="mBack">→ כל הפגישות</button>
    <h1 class="sp">תמונת מצב מהמשימות</h1>
    <button class="btn" data-act="print">הדפסה / PDF</button>
    <button class="btn ghost" data-act="closeMeeting">סיימנו פגישה</button>
  </div>
  <p class="sub noprint">נבנה אוטומטית מהמשימות הפתוחות במערכת, ומה שבוצע מאז הפעם האחרונה שסימנתם "סיימנו פגישה"${since ? ` (${new Date(since).toLocaleDateString('he-IL')})` : ''}.</p>
  <div class="mtitle">פגישה שבועית – ${esc(COMPANY())} ${d}/${m}/${y}</div>
  <div class="matt">נוכחים: ${esc(S.team.map(t => t.name).join(', '))}</div>
  <div style="overflow-x:auto"><table class="mt">
    <thead><tr><th style="width:36px">מס</th><th>נושא</th><th style="width:110px">אחריות</th><th style="width:80px">יעד מקורי</th><th style="width:80px">יעד עדכני</th><th style="width:80px">סטטוס</th></tr></thead>
    <tbody>${sections}</tbody>
  </table></div>`;
}

/* ---------- בורר תאריכים: לוח שנה חודשי ---------- */
const HE_MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];
const isoOf = (y, m, d) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
// שדה תאריך: תיבה שנפתח ממנה לוח שנה, והערך (YYYY-MM-DD) נשמר בשדה נסתר עם אותו id
function dateField(id, value, attrs = '', placeholder = 'בחרו תאריך') {
  return `<span class="dpw"><input type="text" class="dpd" readonly data-dp="iso" value="${esc(value ? fmtFull(value) : '')}" placeholder="${placeholder}" aria-label="${placeholder}"><input type="hidden" ${id ? `id="${id}"` : ''} value="${esc(value || '')}" ${attrs}></span>`;
}
let DP = null; // { el, hidden, mode:'iso'|'text', y, m }
function dpParse(el) {
  if (DP && DP.mode === 'iso') { const v = DP.hidden.value; return v ? new Date(v + 'T00:00:00') : null; }
  const iso = parseDue(el.value, S.mEdit && S.mEdit.date);
  return iso ? new Date(iso + 'T00:00:00') : null;
}
function dpOpen(el) {
  const mode = el.dataset.dp === 'iso' ? 'iso' : 'text';
  DP = { el, mode, hidden: mode === 'iso' ? el.nextElementSibling : null };
  const cur = dpParse(el) || new Date();
  DP.y = cur.getFullYear(); DP.m = cur.getMonth(); DP.sel = dpParse(el);
  dpRender();
}
function dpClose() { const p = document.getElementById('dp'); if (p) p.remove(); DP = null; }
function dpRender() {
  let p = document.getElementById('dp');
  if (!p) { p = document.createElement('div'); p.id = 'dp'; p.className = 'dp'; p.setAttribute('role', 'dialog'); p.setAttribute('aria-label', 'בחירת תאריך'); document.body.appendChild(p); }
  const { y, m } = DP;
  const first = new Date(y, m, 1).getDay(); // 0 = ראשון
  const days = new Date(y, m + 1, 0).getDate();
  const t = today(), selIso = DP.sel ? isoOf(DP.sel.getFullYear(), DP.sel.getMonth(), DP.sel.getDate()) : '';
  const cells = [];
  for (let i = 0; i < first; i++) cells.push('<span></span>');
  for (let d = 1; d <= days; d++) {
    const iso = isoOf(y, m, d);
    cells.push(`<button type="button" data-dpa="pick" data-v="${iso}" class="${iso === t ? 'today' : ''} ${iso === selIso ? 'sel' : ''}">${d}</button>`);
  }
  const years = []; for (let yy = new Date().getFullYear() - 3; yy <= new Date().getFullYear() + 6; yy++) years.push(yy);
  p.innerHTML = `
    <div class="dph">
      <button type="button" data-dpa="prev" aria-label="חודש קודם">›</button>
      <select data-dpa="month" aria-label="חודש">${HE_MONTHS.map((n, i) => `<option value="${i}" ${i === m ? 'selected' : ''}>${n}</option>`).join('')}</select>
      <select data-dpa="year" aria-label="שנה">${years.map(yy => `<option ${yy === y ? 'selected' : ''}>${yy}</option>`).join('')}</select>
      <button type="button" data-dpa="next" aria-label="חודש הבא">‹</button>
    </div>
    <div class="dpw7">${['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ש'].map(d => `<span>${d}</span>`).join('')}</div>
    <div class="dpg">${cells.join('')}</div>
    <div class="dpf">
      <button type="button" data-dpa="today">היום</button>
      ${DP.mode === 'text' ? '<button type="button" data-dpa="word" data-v="שוטף">שוטף</button><button type="button" data-dpa="word" data-v="לידיעה">לידיעה</button>' : ''}
      <button type="button" data-dpa="clear">נקה</button>
      <button type="button" data-dpa="close">סגור</button>
    </div>`;
  // מיקום: מתחת לשדה במחשב, חלונית תחתונה בטלפון
  if (window.innerWidth >= 560) {
    const r = DP.el.getBoundingClientRect();
    const w = 300, h = p.offsetHeight || 340;
    let top = r.bottom + 6, left = Math.min(Math.max(8, r.right - w), window.innerWidth - w - 8);
    if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 6);
    p.style.cssText = `position:fixed;top:${top}px;left:${left}px;width:${w}px`;
  } else p.style.cssText = '';
}
function dpSet(iso, word) {
  const { el, mode, hidden } = DP;
  if (mode === 'iso') { hidden.value = iso || ''; el.value = iso ? fmtFull(iso) : ''; hidden.dispatchEvent(new Event('input', { bubbles: true })); hidden.dispatchEvent(new Event('change', { bubbles: true })); }
  else { el.value = word != null ? word : iso ? `${+iso.slice(8, 10)}.${+iso.slice(5, 7)}` : ''; el.dispatchEvent(new Event('input', { bubbles: true })); }
  dpClose();
}
document.addEventListener('click', e => {
  const a = e.target.closest('[data-dpa]');
  if (a && DP) {
    e.stopPropagation(); e.preventDefault();
    const k = a.dataset.dpa;
    if (k === 'prev') { DP.m--; if (DP.m < 0) { DP.m = 11; DP.y--; } dpRender(); }
    else if (k === 'next') { DP.m++; if (DP.m > 11) { DP.m = 0; DP.y++; } dpRender(); }
    else if (k === 'pick') dpSet(a.dataset.v);
    else if (k === 'today') dpSet(today());
    else if (k === 'clear') dpSet('', '');
    else if (k === 'word') dpSet('', a.dataset.v);
    else if (k === 'close') dpClose();
    return;
  }
  const f = e.target.closest('[data-dp]');
  if (f) { dpOpen(f); return; }
  if (DP && !e.target.closest('#dp')) dpClose();
}, true);
document.addEventListener('change', e => {
  if (!DP || !e.target.dataset) return;
  if (e.target.dataset.dpa === 'month') { DP.m = +e.target.value; dpRender(); }
  if (e.target.dataset.dpa === 'year') { DP.y = +e.target.value; dpRender(); }
}, true);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && DP) { dpClose(); e.stopPropagation(); } }, true);
window.addEventListener('resize', () => { if (DP) dpRender(); });

/* ---------- sheets ---------- */
function openSheet(html) { $sheet.innerHTML = `<div class="box" role="dialog" aria-modal="true">${html}</div>`; $sheet.hidden = false; }
function closeSheet() { $sheet.hidden = true; $sheet.innerHTML = ''; }
const head = (title, sub) => `<div class="row"><div class="sp">${sub ? `<span class="proj">${esc(sub)}</span>` : ''}</div><button class="x" data-act="close" aria-label="סגירה">×</button></div><h3>${esc(title)}</h3>`;
const ownersChecks = sel => `<div class="checks">${[...S.team.map(t => t.name), 'כולם'].map(n => `<label><input type="checkbox" name="owners" value="${esc(n)}" ${(sel || []).includes(n) ? 'checked' : ''}> ${esc(n)}</label>`).join('')}</div>`;

let draft = {};
function sheetItem(id) {
  const it = S.items.find(x => x.id === id); if (!it) return;
  draft = { id, status: it.status || 'open' };
  openSheet(`${head(it.text, projName(it.projectId))}
    <div class="m" style="font-size:13px;color:#4B5563">אחריות: ${esc((it.owners || []).join(', ') || '—')} · ${KIND[it.kind]}${it.dueOrig ? ` · יעד מקורי ${fmtD(it.dueOrig)}` : ''} ${dueChip(it)}</div>
    ${it.remindAt ? `<div style="font-size:13px">🔔 תזכורת ${esc(fmtRemind(it.remindAt))} ל${esc((it.remindTo || []).join(', '))}${it.reminderSent ? ' (נשלחה)' : ''}</div>` : ''}
    ${it.kind === 'task' ? `<div style="font-size:13px;color:#4B5563">מה המצב?</div>
    <div class="seg">${Object.entries(STATUS).map(([k, l]) => `<button class="${k}" data-act="st" data-v="${k}" aria-pressed="${draft.status === k}">${l}</button>`).join('')}</div>
    <label id="why-box" ${draft.status === 'stuck' ? '' : 'hidden'} class="whyl">למה זה תקוע? (חובה)<textarea id="f-why" placeholder="למשל: מחכים לאישור יועץ בטיחות">${esc(it.stuckReason || '')}</textarea></label>
    <label>יעד עדכני${dateField('f-due', it.due || '')}</label>` : ''}
    <label>הערה, מחיר או פרטים<textarea id="f-note" placeholder="למשל: נסגר ב-12,000 ₪, מתחיל ביום ראשון">${esc(it.note || '')}</textarea></label>
    <div class="row"><button class="btn sp" data-act="saveItem">שמור עדכון</button>${it.private ? '' : waButtons(it.owners, 'saveItem')}</div>
    ${it.private ? '' : waHint(it.owners)}
    <div class="row"><button class="btn ghost sm" data-act="editItem" data-id="${id}">עריכה מלאה</button><button class="btn ghost sm" data-act="editItem" data-id="${id}">🔔 הגדר תזכורת</button></div>
    ${it.updatedBy ? `<div class="hist">עודכן לאחרונה ע״י ${esc(it.updatedBy)} ${fmtAgo(ts(it.updatedAt))}</div>` : ''}`);
}

function sheetItemForm(id, projectId) {
  const it = id ? S.items.find(x => x.id === id) : { projectId: projectId || (S.projects[0] || {}).id, kind: 'task', owners: [me()], status: 'open' };
  openSheet(`${head(id ? 'עריכת פריט' : 'פריט חדש')}
    <label>נושא<textarea id="f-text">${esc(it.text || '')}</textarea></label>
    <div class="two">
      <label>פרויקט<select id="f-proj">${S.projects.map(p => `<option value="${p.id}" ${p.id === it.projectId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
      <label>סוג<select id="f-kind">${Object.entries(KIND).map(([k, l]) => `<option value="${k}" ${k === it.kind ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    </div>
    <label class="privl"><input type="checkbox" id="f-priv" ${it.private ? 'checked' : ''} ${id && it.ownerUid && it.ownerUid !== S.user.uid ? 'disabled' : ''}> 🔒 משימה פרטית: רק אני רואה אותה, ורק ב"המשימות שלי"</label>
    <div id="owners-box" ${it.private ? 'hidden' : ''}><div style="font-size:13px;color:#4B5563">אחריות</div>${ownersChecks(it.owners)}</div>
    <div class="two">
      <label>תאריך יעד${dateField('f-due2', it.due || '')}</label>
      <label style="flex-direction:row;align-items:center;gap:8px;margin-top:18px"><input type="checkbox" id="f-urg" ${it.urgent ? 'checked' : ''}> דחוף</label>
    </div>
    <label>הערה<textarea id="f-note2">${esc(it.note || '')}</textarea></label>
    <fieldset class="rem"><legend>🔔 תזכורת לטלפון</legend>
      <div class="two"><label>תאריך${dateField('f-rd', (it.remindAt || '').split('T')[0] || '')}</label>
      <label>שעה<input type="time" id="f-rt" value="${esc((it.remindAt || '').split('T')[1] || '08:00')}"></label></div>
      <div id="remto-box" ${it.private ? 'hidden' : ''}><div style="font-size:13px;color:#4B5563">למי לשלוח? (ברירת מחדל: האחראים)</div>
      <div class="checks">${S.team.map(t => `<label><input type="checkbox" name="remindTo" value="${esc(t.name)}" ${(it.remindTo || []).includes(t.name) ? 'checked' : ''}> ${esc(t.name)}</label>`).join('')}</div></div>
      ${it.remindAt ? `<button class="btn ghost sm" data-act="clearRemind" type="button">בטל תזכורת</button>` : ''}
    </fieldset>
    <div class="row"><button class="btn sp" data-act="saveItemForm" data-id="${id || ''}">שמירה</button>
    ${id ? `<button class="btn danger" data-act="delItem" data-id="${id}">מחיקה</button>` : ''}</div>`);
}

function sheetSub(id) {
  const s = id ? S.subs.find(x => x.id === id) : { projectId: S.fSubProject || (S.projects[0] || {}).id, stage: -1, owners: [me()] };
  draft = { sid: id, stage: s.stage ?? -1 };
  openSheet(`${head(id ? s.trade : 'סגירת קבלן חדשה', id ? projName(s.projectId) : '')}
    <div class="two">
      <label>פרויקט<select id="s-proj">${S.projects.map(p => `<option value="${p.id}" ${p.id === s.projectId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
      <label>מקצוע<input type="text" id="s-trade" value="${esc(s.trade || '')}" placeholder="חשמל, שלד, איטום…"></label>
    </div>
    <div style="font-size:13px;color:#4B5563">באיזה שלב?</div>
    <div class="seg five">${[-1, 0, 1, 2, 3, 4].map(i => `<button data-act="stage" data-v="${i}" aria-pressed="${draft.stage === i}">${stageName(i)}</button>`).join('')}</div>
    <label>קבלן / מי קיבל הצעה<input type="text" id="s-con" value="${esc(s.contractors || '')}"></label>
    <label>מחיר / תנאים<input type="text" id="s-price" value="${esc(s.price || '')}" placeholder="למשל: 180,000 ₪ או דקל פחות 15%"></label>
    <div style="font-size:13px;color:#4B5563">אחריות</div>${ownersChecks(s.owners)}
    <label>הערה<textarea id="s-note">${esc(s.note || '')}</textarea></label>
    <div class="row"><button class="btn sp" data-act="saveSub">שמירה</button>${waButtons(s.owners, 'saveSub')}${id ? waHint(s.owners) : ''}
    ${id ? `<button class="btn danger" data-act="delSub" data-id="${id}">מחיקה</button>` : ''}</div>`);
}

function sheetProject(id) {
  const p = id ? S.projects.find(x => x.id === id) : {};
  openSheet(`${head(id ? 'עריכת פרויקט' : 'פרויקט חדש')}
    <label>שם הפרויקט<input type="text" id="p-name" value="${esc(p.name || '')}"></label>
    ${id ? `<label style="flex-direction:row;align-items:center;gap:8px"><input type="checkbox" id="p-arch" ${p.archived ? 'checked' : ''}> הפרויקט הסתיים (להסתיר)</label>` : ''}
    <button class="btn" data-act="saveProject" data-id="${id || ''}">שמירה</button>`);
}

function sheetWho() {
  openSheet(`${head('מי אתה?')}
    <p class="sub" style="margin:0">בחר את השם שלך, כדי שהמערכת תציג לך את המשימות שלך. זה נשמר פעם אחת.</p>
    <div class="list">${S.team.filter(t => !t.email).map(t => `<button class="btn ghost" data-act="iAm" data-v="${esc(t.name)}">${esc(t.name)}</button>`).join('')}
    <button class="btn ghost" data-act="iAm" data-v="">אני לא ברשימה – להוסיף אותי</button></div>`);
}

const teamRow = (t = {}, d = 0) => `<div class="trow"><input type="text" placeholder="שם" value="${esc(t.name || '')}" data-team="name"><input type="email" placeholder="מייל" value="${esc(t.email || '')}" data-team="email" dir="ltr"><input type="tel" placeholder="טלפון" value="${esc(t.phone || '')}" data-team="phone" dir="ltr"><span class="dev ${t.name ? (d ? 'on' : 'off') : ''}" title="מכשירים עם התראות">${t.name ? `🔔 ${d}` : ''}</span></div>`;
function sheetTeam() {
  const rows = [...S.team, { name: '', email: '', phone: '' }];
  const dev = name => S.tokens.filter(t => t.name === name).length;
  openSheet(`${head('אנשי הצוות')}
    <p class="sub" style="margin:0">השם מופיע באחריות על משימות. המייל מחבר בין החשבון לשם. הטלפון משמש לכפתור הוואטסאפ. 🔔 = בכמה מכשירים הופעלו התראות.</p>
    <div id="team-rows" style="display:flex;flex-direction:column;gap:8px">${rows.map(t => teamRow(t, dev(t.name))).join('')}</div>
    <button class="btn ghost sm" data-act="teamRow">+ עוד שורה</button>
    <button class="btn" data-act="saveTeam">שמירה</button>`);
}

/* ---------- actions ---------- */
async function seed() {
  const b = writeBatch(db);
  SEED_PROJECTS.forEach(p => b.set(doc(db, 'projects', p.id), { name: p.name, order: p.order, archived: false }));
  SEED_ITEMS.forEach(([projectId, text, kind, owners, due = '', urgent = false, note = '']) => {
    b.set(doc(collection(db, 'items')), { projectId, text, kind, owners, due, dueOrig: due, urgent, note, status: 'open', private: false, ownerUid: S.user.uid, createdBy: me(), createdAt: serverTimestamp(), updatedAt: serverTimestamp(), updatedBy: me() });
  });
  SEED_SUBS.forEach(([projectId, trade, contractors, stage, note, owners]) => {
    b.set(doc(collection(db, 'subs')), { projectId, trade, contractors, stage, note, owners, price: '', updatedAt: serverTimestamp() });
  });
  b.set(doc(db, 'settings', 'main'), { team: SEED_TEAM.map(name => ({ name, email: '' })) }, { merge: true });
  await b.commit();
  await logUpdate('נטענו הנתונים מהפגישה השבועית של 22.11');
  toast('הנתונים נטענו');
}

const vals = name => [...$sheet.querySelectorAll(`input[name=${name}]:checked`)].map(i => i.value);

async function handle(act, el) {
  const v = el.dataset.v, id = el.dataset.id;
  switch (act) {
    case 'forgot': {
      const email = document.getElementById('l-email').value.trim();
      if (!email) { renderLogin('כתבו קודם את המייל שלכם, ואז לחצו "שכחתי סיסמה"'); return; }
      try { await sendPasswordResetEmail(auth, email); renderLogin('', 'אם המייל רשום במערכת, נשלח אליו קישור להחלפת סיסמה. כדאי לבדוק גם בספאם.'); }
      catch (e) { renderLogin(authMsg(e)); }
      break;
    }
    case 'logout': await signOut(auth); break;
    case 'tab': if (S.mEdit) { await syncMeetingTasks(); await mSave(); } if (v === 'meeting' && S.tab === 'meeting') { S.mEdit = null; S.autoSum = false; } S.tab = v; localStorage.setItem('tab', v); render(true); window.scrollTo(0, 0); break;
    case 'fPerson': S.fPerson = v; render(); break;
    case 'fDone': S.fShowDone = !S.fShowDone; render(); break;
    case 'enablePush': el.disabled = true; await enablePush(); break;
    case 'view': S.view = v; localStorage.setItem('view', v); render(); break;
    case 'fStatus': S.fStatus = v; render(); break;
    case 'clearRemind': { const h = document.getElementById('f-rd'); h.value = ''; h.previousElementSibling.value = ''; el.remove(); break; }
    case 'fSubOpen': S.fSubOpen = !S.fSubOpen; render(); break;
    case 'fSubProject': S.fSubProject = v; render(); break;
    case 'goSubs': S.fSubProject = v; S.tab = 'subs'; render(); break;
    case 'seed': el.disabled = true; el.textContent = 'טוען…'; await seed(); break;
    case 'close': closeSheet(); break;
    case 'openItem': sheetItem(id); break;
    case 'editItem': sheetItemForm(id); break;
    case 'newItem': sheetItemForm(null, v); break;
    case 'openSub': sheetSub(id); break;
    case 'newSub': sheetSub(null); break;
    case 'newProject': sheetProject(null); break;
    case 'editProject': sheetProject(id); break;
    case 'team': sheetTeam(); break;
    case 'teamRow': document.getElementById('team-rows').insertAdjacentHTML('beforeend', teamRow()); break;
    case 'st':
      draft.status = v;
      $sheet.querySelectorAll('[data-act=st]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === v)));
      { const w = document.getElementById('why-box'); if (w) { w.hidden = v !== 'stuck'; if (v === 'stuck') document.getElementById('f-why').focus(); } }
      break;
    case 'stage':
      draft.stage = Number(v);
      $sheet.querySelectorAll('[data-act=stage]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === v)));
      break;
    case 'saveItem': {
      const waTo = v && v.startsWith('wa:') ? waPicked(v) : '';
      const it = S.items.find(x => x.id === draft.id);
      const note = document.getElementById('f-note').value.trim();
      const dueEl = document.getElementById('f-due');
      const upd = { note, updatedAt: serverTimestamp(), updatedBy: me() };
      if (it.kind === 'task') {
        const why = (document.getElementById('f-why') || {}).value || '';
        if (draft.status === 'stuck' && !why.trim()) { toast('כתבו למה המשימה תקועה'); document.getElementById('f-why').focus(); return; }
        upd.stuckReason = draft.status === 'stuck' ? why.trim() : '';
        upd.status = draft.status;
        if (draft.status === 'done' && it.status !== 'done') upd.doneAt = serverTimestamp();
        if (dueEl) upd.due = dueEl.value;
      }
      await updateDoc(doc(db, 'items', it.id), upd);
      const msg = `${projName(it.projectId)} | ${it.text}${it.kind === 'task' ? ` ← ${STATUS[draft.status]}` : ''}${upd.stuckReason ? ` (סיבה: ${upd.stuckReason})` : ''}${note && note !== it.note ? ` · ${note}` : ''}`;
      if (!it.private) await logUpdate(msg, { type: 'item', id: it.id });
      closeSheet(); toast('העדכון נשמר ומופיע אצל כולם');
      if (waTo) { const t = S.team.find(x => x.name === waTo); window.open(waLink(`עדכון מ${me()}: ${msg}`, waPhone(t && t.phone)), '_blank'); }
      break;
    }
    case 'saveItemForm': {
      const text = document.getElementById('f-text').value.trim();
      if (!text) { toast('צריך לכתוב נושא'); return; }
      const data = {
        text, projectId: document.getElementById('f-proj').value, kind: document.getElementById('f-kind').value,
        owners: vals('owners'), due: document.getElementById('f-due2').value, urgent: document.getElementById('f-urg').checked,
        note: document.getElementById('f-note2').value.trim(), updatedAt: serverTimestamp(), updatedBy: me()
      };
      const rd = document.getElementById('f-rd').value, rt = document.getElementById('f-rt').value || '08:00';
      const old = id ? S.items.find(x => x.id === id) : {};
      data.private = document.getElementById('f-priv').checked;
      if (data.private) data.owners = [me()];
      data.remindAt = rd ? `${rd}T${rt}` : '';
      data.remindTo = !rd ? [] : data.private ? [me()] : (vals('remindTo').length ? vals('remindTo') : data.owners.filter(o => o !== 'כולם'));
      if (data.remindAt !== (old.remindAt || '')) data.reminderSent = false;
      if (id) {
        if (!old.ownerUid) data.ownerUid = S.user.uid;
        await updateDoc(doc(db, 'items', id), data);
      } else {
        await addDoc(collection(db, 'items'), { ...data, ownerUid: S.user.uid, createdBy: me(), dueOrig: data.due, status: 'open', createdAt: serverTimestamp() });
        if (!data.private) await logUpdate(`משימה חדשה ב${projName(data.projectId)}: ${text}${data.owners.length ? ` (${data.owners.join(', ')})` : ''}`);
      }
      closeSheet(); toast('נשמר');
      break;
    }
    case 'delItem':
      if (!confirm('למחוק את הפריט? אי אפשר לבטל.')) return;
      await deleteDoc(doc(db, 'items', id)); closeSheet(); toast('נמחק'); break;
    case 'saveSub': {
      const waTo = v && v.startsWith('wa:') ? waPicked(v) : '';
      const trade = document.getElementById('s-trade').value.trim();
      if (!trade) { toast('צריך לכתוב מקצוע'); return; }
      const data = {
        projectId: document.getElementById('s-proj').value, trade, stage: draft.stage,
        contractors: document.getElementById('s-con').value.trim(), price: document.getElementById('s-price').value.trim(),
        owners: vals('owners'), note: document.getElementById('s-note').value.trim(), updatedAt: serverTimestamp(), updatedBy: me()
      };
      const old = draft.sid ? S.subs.find(x => x.id === draft.sid) : null;
      if (old) await updateDoc(doc(db, 'subs', old.id), data); else await addDoc(collection(db, 'subs'), data);
      const msg = `${projName(data.projectId)} | קבלן ${trade}${data.contractors ? ` (${data.contractors})` : ''} ← ${stageName(data.stage)}${data.price ? ` · ${data.price}` : ''}`;
      if (!old || old.stage !== data.stage || old.price !== data.price || old.contractors !== data.contractors) await logUpdate(msg, { type: 'sub' });
      closeSheet(); toast('נשמר');
      if (waTo) { const t = S.team.find(x => x.name === waTo); window.open(waLink(`עדכון מ${me()}: ${msg}`, waPhone(t && t.phone)), '_blank'); }
      break;
    }
    case 'delSub':
      if (!confirm('למחוק את השורה? אי אפשר לבטל.')) return;
      await deleteDoc(doc(db, 'subs', id)); closeSheet(); toast('נמחק'); break;
    case 'saveProject': {
      const name = document.getElementById('p-name').value.trim();
      if (!name) return;
      if (id) await updateDoc(doc(db, 'projects', id), { name, archived: document.getElementById('p-arch').checked });
      else {
        await addDoc(collection(db, 'projects'), { name, order: S.projects.length, archived: false });
        await logUpdate(`פרויקט חדש: ${name}`);
      }
      closeSheet(); toast('נשמר'); break;
    }
    case 'saveTeam': {
      const names = [...$sheet.querySelectorAll('[data-team=name]')], emails = [...$sheet.querySelectorAll('[data-team=email]')], phones = [...$sheet.querySelectorAll('[data-team=phone]')];
      const team = names.map((n, i) => ({ name: n.value.trim(), email: emails[i].value.trim().toLowerCase(), phone: phones[i].value.trim() })).filter(t => t.name);
      await setDoc(doc(db, 'settings', 'main'), { team }, { merge: true });
      closeSheet(); toast('הצוות עודכן'); break;
    }
    case 'iAm': {
      const email = (S.user.email || '').toLowerCase();
      const team = S.team.map(t => ({ ...t }));
      const hit = team.find(t => t.name === v);
      if (hit) hit.email = email; else team.push({ name: S.user.displayName || email, email });
      await setDoc(doc(db, 'settings', 'main'), { team }, { merge: true });
      closeSheet(); toast('שלום ' + (hit ? hit.name : (S.user.displayName || ''))); setTimeout(refreshPushName, 500); break;
    }
    case 'print': if (S.mEdit) await mSave(); window.print(); break;
    case 'autoSum': S.autoSum = true; render(true); break;
    case 'newMeeting': sheetNewMeeting(); break;
    case 'createMeeting': {
      const date = document.getElementById('nm-date').value || today();
      const mode = ($sheet.querySelector('input[name=nm-mode]:checked') || {}).value || 'empty';
      const ref = doc(collection(db, 'meetings'));
      const m = { id: ref.id, date, attendees: document.getElementById('nm-att').value.trim(), sections: newSections(mode), createdBy: me() };
      await setDoc(ref, { date: m.date, attendees: m.attendees, sections: m.sections, createdBy: me(), createdAt: serverTimestamp(), updatedAt: serverTimestamp(), updatedBy: me() });
      await logUpdate(`נפתחה פגישה חדשה ל-${fmtFull(date)}`);
      closeSheet(); S.mEdit = m; S.mDirty = false; S.autoSum = false; render(true); window.scrollTo(0, 0);
      break;
    }
    case 'openMeeting': {
      const m = S.meetings.find(x => x.id === id); if (!m) return;
      S.mEdit = JSON.parse(JSON.stringify({ id: m.id, date: m.date, attendees: m.attendees, sections: m.sections || [], createdBy: m.createdBy }));
      S.mDirty = false; pullFromTasks(S.mEdit); render(true); window.scrollTo(0, 0); break;
    }
    case 'mBack': {
      if (S.mEdit) { const res = await syncMeetingTasks(); await mSave(); if (res.created + res.updated) toast(`נשלחו ${res.created + res.updated} משימות לאחראים`); }
      S.mEdit = null; S.autoSum = false; render(true); break;
    }
    case 'mSync': {
      el.disabled = true; el.textContent = 'שולח…';
      const res = await syncMeetingTasks();
      toast(res.created + res.updated ? `${res.created ? `נוצרו ${res.created} משימות` : ''}${res.created && res.updated ? ', ' : ''}${res.updated ? `עודכנו ${res.updated}` : ''}. הן מופיעות אצל האחראים` : 'אין שינויים לשלוח');
      render(true); break;
    }
    case 'mAddRow': { const [i, k] = v.split('-'); const sec = S.mEdit.sections[+i]; (sec[k] = sec[k] || []).push(emptyRow()); render(true); mSchedule();
      const ta = document.querySelectorAll(`textarea[data-s="${i}"][data-k="${k}"]`); if (ta.length) ta[ta.length - 1].focus(); break; }
    case 'mDelRow': { const [i, k, j] = v.split('-'); const row = S.mEdit.sections[+i][k][+j];
      if ((row.topic || '').trim() && !confirm('למחוק את השורה?')) return;
      S.mEdit.sections[+i][k].splice(+j, 1); render(true); mSchedule(); break; }
    case 'mAddSec': S.mEdit.sections.push({ name: 'סעיף חדש', rows: [emptyRow()], subs: [] }); render(true); mSchedule(); break;
    case 'mDelSec': if (!confirm('למחוק את כל הסעיף, כולל השורות שבו?')) return; S.mEdit.sections.splice(+v, 1); render(true); mSchedule(); break;
    case 'mDelete':
      if (!confirm(`למחוק את הפגישה של ${fmtFull(S.mEdit.date)}? אי אפשר לבטל.`)) return;
      clearTimeout(mTimer); await deleteDoc(doc(db, 'meetings', S.mEdit.id)); S.mEdit = null; S.mDirty = false; render(true); toast('הפגישה נמחקה'); break;
    case 'closeMeeting':
      if (!confirm('לסמן שהפגישה הסתיימה? משימות שבוצעו יירדו מהטבלה של הפגישה הבאה.')) return;
      await setDoc(doc(db, 'settings', 'main'), { lastMeetingAt: serverTimestamp() }, { merge: true });
      await logUpdate('סומן "סיימנו פגישה" בתמונת המצב'); toast('נשמר'); break;
  }
}

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el || el.tagName === 'INPUT' || el.tagName === 'SELECT') return;
  e.preventDefault();
  handle(el.dataset.act, el).catch(err => { console.error(err); toast('שגיאה: ' + (err.code || err.message)); });
});
document.addEventListener('submit', async e => {
  if (e.target.id !== 'login-form') return;
  e.preventDefault();
  const btn = e.target.querySelector('button[type=submit]');
  btn.disabled = true; btn.textContent = 'נכנס…';
  try { await signInWithEmailAndPassword(auth, document.getElementById('l-email').value.trim(), document.getElementById('l-pass').value); }
  catch (err) { renderLogin(authMsg(err)); }
});
document.addEventListener('toggle', e => { const k = e.target.dataset && e.target.dataset.mkey; if (k) { if (e.target.open) S.openMonths.add(k); else S.openMonths.delete(k); } }, true);
document.addEventListener('input', e => { if (e.target.dataset && e.target.dataset.m) onMeetingInput(e.target); });
window.addEventListener('resize', () => { if (S.mEdit) autosizeAll(); });
window.addEventListener('beforeunload', e => { if (S.mDirty) { mSave(); e.preventDefault(); e.returnValue = ''; } });
document.addEventListener('change', e => {
  const a = e.target.dataset && e.target.dataset.act;
  if (e.target.id === 'f-priv') { const on = e.target.checked; ['owners-box', 'remto-box'].forEach(x => { const el = document.getElementById(x); if (el) el.hidden = on; }); }
  if (a === 'fPersonSel') { S.fPerson = e.target.value; render(); }
  if (a === 'fProjectSel') { S.fProject = e.target.value; render(); }
});
$sheet.addEventListener('click', e => { if (e.target === $sheet) closeSheet(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$sheet.hidden) closeSheet(); });
