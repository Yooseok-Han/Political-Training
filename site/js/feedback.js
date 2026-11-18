/**
 * 교육자 피드백 어댑터 — 좋아요(공개 집계) + 1:1 문의(비공개 접수)
 *
 * 공개 인터페이스 (편집기·대본 페이지와 사이트 전체가 이것만 쓴다)
 *   getLikes(ids)            → Promise<{ [id]: { count:number, liked:boolean } }>
 *   toggleLike(id)           → Promise<{ count:number, liked:boolean }>   (한 사람이 자료 하나에 한 번, 다시 누르면 취소)
 *   submitInquiry(payload)   → Promise<{ ok:true, via:'firebase'|'email' }>
 *                              payload = { materialId, type, message, contact }
 *   getStatus()              → Promise<{ mode:'firebase'|'local', shared:boolean, label:string, inquiry:'firebase'|'email'|'none', email:string, note:string }>
 *
 * 저장 서비스는 site/data/feedback-config.json 에서 고른다. 기본: Firebase(Cloud Firestore + 익명 인증).
 *   likes/{materialId}                 { count }            increment(±1)로 원자적 증감
 *   likes/{materialId}/voters/{uid}    { createdAt }        1인 1회(익명 인증 uid)
 *   inquiries/{autoId}                 { materialId, type, message, contact, createdAt }  생성만 가능(규칙: firestore.rules)
 * 설정이 비어 있거나 Firebase를 불러오지 못하면, 좋아요는 이 브라우저 안에서만 동작('공유 집계 미설정')하고
 * 문의는 설정된 연락 경로(이메일) 안내로 대신한다.
 */

const CONFIG_URL = new URL('../data/feedback-config.json', import.meta.url).href;
const LS_KEY = 'pt-feedback-liked-v1';
const DEFAULT_SDK = '10.14.1';

export const INQUIRY_TYPES = [
  { value: 'fact', label: '사실 오류' },
  { value: 'improve', label: '내용 개선' },
  { value: 'slide', label: '슬라이드 오류' },
  { value: 'etc', label: '기타' }
];
// 편집기 등 다른 화면의 옛 유형 이름도 받아 준다
const TYPE_ALIAS = { error: 'fact', usage: 'etc', request: 'improve', '사실 오류': 'fact', '내용 개선': 'improve', '슬라이드 오류': 'slide', '기타': 'etc' };
const ID_RE = /^[a-z0-9][a-z0-9-]{0,79}$/;

// ------------------------------------------------------------ 브라우저 기록(누른 자료)
function readLiked() {
  try { return JSON.parse(localStorage.getItem(LS_KEY) || '{}') || {}; } catch { return {}; }
}
function writeLiked(map) {
  try { localStorage.setItem(LS_KEY, JSON.stringify(map)); } catch { /* 사생활 보호 모드 등 */ }
}
function setLiked(id, on) {
  const m = readLiked();
  if (on) m[id] = 1; else delete m[id];
  writeLiked(m);
}

// ------------------------------------------------------------ 설정 + 백엔드 준비
let backendPromise = null;

async function loadConfig() {
  try {
    const r = await fetch(CONFIG_URL, { cache: 'no-cache' });
    if (!r.ok) return {};
    return await r.json();
  } catch { return {}; }
}

function firebaseReady(cfg) {
  const f = cfg && cfg.firebase;
  return cfg && (cfg.provider || 'firebase') === 'firebase' && f && f.apiKey && f.projectId && f.appId;
}

function backend() {
  if (backendPromise) return backendPromise;
  backendPromise = (async () => {
    const cfg = await loadConfig();
    const fallback = cfg.inquiryFallback || {};
    const base = { cfg, email: fallback.email || '', note: fallback.note || '' };
    if (!firebaseReady(cfg)) return { ...base, mode: 'local' };
    try {
      const v = /^\d+\.\d+\.\d+$/.test(cfg.sdkVersion || '') ? cfg.sdkVersion : DEFAULT_SDK;
      const cdn = `https://www.gstatic.com/firebasejs/${v}/`;
      const [appMod, authMod, fs] = await Promise.all([
        import(/* @vite-ignore */ cdn + 'firebase-app.js'),
        import(/* @vite-ignore */ cdn + 'firebase-auth.js'),
        import(/* @vite-ignore */ cdn + 'firebase-firestore.js')
      ]);
      const app = appMod.initializeApp(cfg.firebase, 'pt-feedback');
      const auth = authMod.getAuth(app);
      const db = fs.getFirestore(app);
      let uidPromise = null;
      const uid = () => {
        if (!uidPromise) {
          uidPromise = (auth.currentUser ? Promise.resolve(auth.currentUser) : authMod.signInAnonymously(auth).then((c) => c.user))
            .then((u) => u.uid)
            .catch((e) => { uidPromise = null; throw e; });
        }
        return uidPromise;
      };
      return { ...base, mode: 'firebase', fs, db, uid };
    } catch (e) {
      console.warn('[feedback] Firebase를 불러오지 못해 이 브라우저 안에서만 동작합니다.', e);
      return { ...base, mode: 'local', loadError: true };
    }
  })();
  return backendPromise;
}

// ------------------------------------------------------------ 공개 함수
export async function getStatus() {
  const b = await backend();
  const shared = b.mode === 'firebase';
  return {
    mode: b.mode,
    shared,
    label: shared ? '전체 교관 집계' : (b.loadError ? '공유 집계 연결 실패 — 이 브라우저 기록만 표시' : '공유 집계 미설정 — 이 브라우저 기록만 표시'),
    inquiry: shared ? 'firebase' : (b.email ? 'email' : 'none'),
    email: b.email,
    note: b.note
  };
}

export async function getLikes(ids) {
  const list = [...new Set((Array.isArray(ids) ? ids : [ids]).filter(Boolean).map(String))];
  const liked = readLiked();
  const out = {};
  const b = await backend();
  if (b.mode !== 'firebase') {
    for (const id of list) out[id] = { count: liked[id] ? 1 : 0, liked: !!liked[id] };
    return out;
  }
  const { fs, db } = b;
  for (const id of list) out[id] = { count: 0, liked: !!liked[id] };
  try {
    if (list.length > 10) {
      // 자료가 많으면 likes 컬렉션을 한 번에 읽는다(문서 수만큼 읽기 1회씩)
      const snap = await fs.getDocs(fs.collection(db, 'likes'));
      snap.forEach((d) => { if (out[d.id]) out[d.id].count = Math.max(0, Number(d.data().count) || 0); });
    } else {
      await Promise.all(list.map(async (id) => {
        const d = await fs.getDoc(fs.doc(db, 'likes', id));
        if (d.exists()) out[id].count = Math.max(0, Number(d.data().count) || 0);
      }));
      // 상세 화면처럼 자료가 적을 때는 내 투표 기록을 서버와 맞춘다(다른 기기·탭에서 누른 경우)
      if (list.length <= 3) {
        const me = await b.uid();
        await Promise.all(list.map(async (id) => {
          const v = await fs.getDoc(fs.doc(db, 'likes', id, 'voters', me));
          out[id].liked = v.exists();
          setLiked(id, v.exists());
        }));
      }
    }
  } catch (e) {
    console.warn('[feedback] 좋아요 수를 읽지 못했습니다.', e);
  }
  return out;
}

export async function toggleLike(id) {
  id = String(id || '');
  if (!ID_RE.test(id)) throw new Error('자료 id가 올바르지 않습니다.');
  const b = await backend();
  if (b.mode !== 'firebase') {
    const now = !readLiked()[id];
    setLiked(id, now);
    return { count: now ? 1 : 0, liked: now };
  }
  const { fs, db } = b;
  const me = await b.uid();
  const likeRef = fs.doc(db, 'likes', id);
  const voterRef = fs.doc(db, 'likes', id, 'voters', me);
  const voter = await fs.getDoc(voterRef);
  const batch = fs.writeBatch(db);
  if (voter.exists()) {
    batch.delete(voterRef);
    batch.set(likeRef, { count: fs.increment(-1) }, { merge: true });
  } else {
    batch.set(voterRef, { createdAt: fs.serverTimestamp() });
    batch.set(likeRef, { count: fs.increment(1) }, { merge: true });
  }
  await batch.commit();
  const liked = !voter.exists();
  setLiked(id, liked);
  const d = await fs.getDoc(likeRef);
  return { count: d.exists() ? Math.max(0, Number(d.data().count) || 0) : 0, liked };
}

export async function submitInquiry(payload) {
  const p = payload || {};
  const materialId = String(p.materialId || '').trim();
  const type = TYPE_ALIAS[p.type] || (INQUIRY_TYPES.some((t) => t.value === p.type) ? p.type : 'etc');
  const message = String(p.message || '').trim();
  const contact = String(p.contact || '').trim();
  if (!ID_RE.test(materialId)) throw new Error('자료 id가 올바르지 않습니다.');
  if (message.length < 5) throw new Error('내용을 5자 이상 적어 주세요.');
  if (message.length > 2000) throw new Error('내용은 2,000자 이하로 적어 주세요.');
  if (contact.length > 100) throw new Error('연락처는 100자 이하로 적어 주세요.');

  const b = await backend();
  if (b.mode === 'firebase') {
    const { fs, db } = b;
    await b.uid(); // 규칙: 익명 인증 사용자만 접수 가능
    await fs.addDoc(fs.collection(db, 'inquiries'), { materialId, type, message, contact, createdAt: fs.serverTimestamp() });
    return { ok: true, via: 'firebase' };
  }
  if (b.email) {
    const label = (INQUIRY_TYPES.find((t) => t.value === type) || {}).label || type;
    const subject = `[정신전력교육 자료 문의] ${materialId} · ${label}`;
    const body = `자료 id: ${materialId}\n문의 유형: ${label}\n\n${message}\n\n연락처: ${contact || '(없음)'}`;
    location.href = `mailto:${encodeURIComponent(b.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    return { ok: true, via: 'email' };
  }
  throw new Error(b.note || '문의 접수가 아직 설정되지 않았습니다.');
}

const api = { getLikes, toggleLike, submitInquiry, getStatus, INQUIRY_TYPES };
export default api;
if (typeof window !== 'undefined') window.SiteFeedback = api;
