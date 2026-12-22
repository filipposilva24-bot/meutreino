// MeuTreino push (FCM) — lado servidor, sem dependencias externas.
// Segredos SOMENTE em variaveis de ambiente da Vercel:
//   FIREBASE_SERVICE_ACCOUNT  JSON da conta de servico (ou base64 dele)
//   FIREBASE_VAPID_PUBLIC_KEY chave publica Web Push do console Firebase
//   CRON_SECRET               opcional, protege o cron diario da Vercel
const crypto = require('crypto');

const PROJECT_ID = 'diario-natural-push';
const TZ = 'America/Sao_Paulo';

function serviceAccount() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT || '';
  if (!raw) return null;
  try {
    const text = raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
    const sa = JSON.parse(text);
    if (!sa.client_email || !sa.private_key) return null;
    return sa;
  } catch (e) { return null; }
}
function serverReady() {
  return Boolean(serviceAccount() && process.env.FIREBASE_VAPID_PUBLIC_KEY);
}

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlJson(obj) { return b64url(JSON.stringify(obj)); }

let cachedAccessToken = null;
async function googleAccessToken() {
  if (cachedAccessToken && cachedAccessToken.exp > Date.now() + 60000) return cachedAccessToken.token;
  const sa = serviceAccount();
  if (!sa) throw new Error('servidor_nao_configurado');
  const now = Math.floor(Date.now() / 1000);
  const header = b64urlJson({ alg: 'RS256', typ: 'JWT' });
  const claims = b64urlJson({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging https://www.googleapis.com/auth/datastore',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now, exp: now + 3600,
  });
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(header + '.' + claims);
  const jwt = header + '.' + claims + '.' + b64url(signer.sign(sa.private_key));
  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=' + jwt,
  });
  if (!resp.ok) throw new Error('oauth_' + resp.status);
  const data = await resp.json();
  cachedAccessToken = { token: data.access_token, exp: Date.now() + (data.expires_in || 3600) * 1000 };
  return cachedAccessToken.token;
}

/* ---------- verificacao de JWT (ID token Firebase e OIDC do GitHub) ---------- */
function decodeJwt(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new Error('jwt_invalido');
  const parse = (s) => JSON.parse(Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
  return { header: parse(parts[0]), payload: parse(parts[1]), signed: parts[0] + '.' + parts[1], signature: Buffer.from(parts[2].replace(/-/g, '+').replace(/_/g, '/'), 'base64') };
}
function verifyRs256(jwt, publicKeyPem) {
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(jwt.signed);
  return verifier.verify(publicKeyPem, jwt.signature);
}
async function verifyFirebaseIdToken(idToken) {
  const jwt = decodeJwt(idToken);
  const now = Math.floor(Date.now() / 1000);
  if (jwt.payload.aud !== PROJECT_ID) throw new Error('aud_invalida');
  if (jwt.payload.iss !== 'https://securetoken.google.com/' + PROJECT_ID) throw new Error('iss_invalida');
  if (!jwt.payload.exp || jwt.payload.exp < now) throw new Error('token_expirado');
  if (!jwt.payload.sub) throw new Error('sem_usuario');
  const resp = await fetch('https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com');
  if (!resp.ok) throw new Error('certs_indisponiveis');
  const certs = await resp.json();
  const cert = certs[jwt.header.kid];
  if (!cert || !verifyRs256(jwt, cert)) throw new Error('assinatura_invalida');
  return jwt.payload; // sub = uid
}
async function verifyGithubOidc(token) {
  const jwt = decodeJwt(token);
  const now = Math.floor(Date.now() / 1000);
  if (jwt.payload.iss !== 'https://token.actions.githubusercontent.com') throw new Error('iss_invalida');
  if (jwt.payload.aud !== 'meutreino-push') throw new Error('aud_invalida');
  if (!jwt.payload.exp || jwt.payload.exp < now) throw new Error('token_expirado');
  if (jwt.payload.repository !== 'filipposilva24-bot/meutreino') throw new Error('repo_invalido');
  if (jwt.payload.ref !== 'refs/heads/main') throw new Error('ref_invalida');
  if (String(jwt.payload.workflow_ref || '').indexOf('.github/workflows/push-lembrete.yml') < 0) throw new Error('workflow_invalido');
  const resp = await fetch('https://token.actions.githubusercontent.com/.well-known/jwks');
  if (!resp.ok) throw new Error('jwks_indisponivel');
  const jwks = await resp.json();
  const jwk = (jwks.keys || []).find((k) => k.kid === jwt.header.kid);
  if (!jwk) throw new Error('chave_nao_encontrada');
  const pem = crypto.createPublicKey({ key: jwk, format: 'jwk' }).export({ type: 'spki', format: 'pem' });
  if (!verifyRs256(jwt, pem)) throw new Error('assinatura_invalida');
  return jwt.payload;
}

/* ---------- Firestore REST (conta de servico) ---------- */
const FS_BASE = 'https://firestore.googleapis.com/v1/projects/' + PROJECT_ID + '/databases/(default)/documents';
async function fsFetch(path, options) {
  const token = await googleAccessToken();
  const resp = await fetch(FS_BASE + path, Object.assign({}, options || {}, {
    headers: Object.assign({ Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, (options || {}).headers || {}),
  }));
  if (resp.status === 404) return null;
  if (!resp.ok) throw new Error('firestore_' + resp.status);
  return resp.json();
}
function decodeFields(fields) {
  const out = {};
  Object.keys(fields || {}).forEach((k) => { out[k] = decodeValue(fields[k]); });
  return out;
}
function decodeValue(v) {
  if (!v || typeof v !== 'object') return null;
  if ('stringValue' in v) return v.stringValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(decodeValue);
  if ('mapValue' in v) return decodeFields(v.mapValue.fields || {});
  return null;
}
function encodeValue(v) {
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(encodeValue) } };
  if (v && typeof v === 'object') return { mapValue: { fields: encodeFields(v) } };
  return { nullValue: null };
}
function encodeFields(obj) {
  const out = {};
  Object.keys(obj || {}).forEach((k) => { out[k] = encodeValue(obj[k]); });
  return out;
}
async function listPushDevices(uid) {
  const data = await fsFetch('/users/' + encodeURIComponent(uid) + '/pushDevices?pageSize=50');
  return ((data && data.documents) || []).map((d) => Object.assign({ _name: d.name, _id: d.name.split('/').pop() }, decodeFields(d.fields)));
}
async function listAllPushDevices() {
  const users = await fsFetch('/users?pageSize=200');
  const out = [];
  for (const u of ((users && users.documents) || [])) {
    const uid = u.name.split('/').pop();
    const devices = await listPushDevices(uid);
    devices.forEach((d) => out.push(Object.assign({ uid }, d)));
  }
  return out;
}
async function patchDevice(uid, deviceId, fields) {
  const mask = Object.keys(fields).map((k) => 'updateMask.fieldPaths=' + encodeURIComponent(k)).join('&');
  return fsFetch('/users/' + encodeURIComponent(uid) + '/pushDevices/' + encodeURIComponent(deviceId) + '?' + mask, {
    method: 'PATCH',
    body: JSON.stringify({ fields: encodeFields(fields) }),
  });
}
async function deleteDevice(uid, deviceId) {
  return fsFetch('/users/' + encodeURIComponent(uid) + '/pushDevices/' + encodeURIComponent(deviceId), { method: 'DELETE' });
}

/* ---------- FCM HTTP v1 ---------- */
async function sendPush(token, title, body) {
  const accessToken = await googleAccessToken();
  const resp = await fetch('https://fcm.googleapis.com/v1/projects/' + PROJECT_ID + '/messages:send', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: {
        token,
        notification: { title, body },
        data: { url: '/' },
        webpush: {
          headers: { Urgency: 'high' },
          notification: { icon: '/icon.svg', badge: '/icon.svg' },
          fcm_options: { link: '/' },
        },
      },
    }),
  });
  if (resp.ok) return { ok: true };
  const text = await resp.text().catch(() => '');
  const unregistered = resp.status === 404 || text.indexOf('UNREGISTERED') >= 0 || text.indexOf('registration-token-not-registered') >= 0;
  return { ok: false, status: resp.status, unregistered };
}

/* ---------- regra do lembrete (America/Sao_Paulo) ---------- */
function spNow(date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date || new Date());
  const get = (t) => (parts.find((p) => p.type === t) || {}).value;
  const weekdayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    date: get('year') + '-' + get('month') + '-' + get('day'),
    weekday: weekdayMap[get('weekday')],
    minutes: Number(get('hour')) * 60 + Number(get('minute')),
  };
}
// Janela de 2h apos o horario escolhido: o verificador roda de hora em hora
// (GitHub Actions) e as 18h (cron Vercel); lastSentDate evita duplicar.
function reminderDue(device, now) {
  const r = device && device.reminder;
  if (!r || r.enabled !== true) return false;
  const weekdays = Array.isArray(r.weekdays) ? r.weekdays.map(Number) : [];
  if (weekdays.indexOf(now.weekday) < 0) return false;
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(r.time || '18:00');
  if (!m) return false;
  const target = Number(m[1]) * 60 + Number(m[2]);
  if (now.minutes < target || now.minutes >= target + 120) return false;
  if (device.lastSentDate === now.date) return false;
  return true;
}

// Aviso antes de quebrar a sequencia: sexta a domingo, meta nao batida,
// no horario do lembrete (ou 18h), 1x por dia (lastStreakWarnDate).
function streakWarnDue(device, now) {
  const st = device && device.streak;
  if (!st || !st.goal) return false;
  if (now.weekday < 5 && now.weekday !== 0) return false;
  if (Number(st.doneDays || 0) >= Number(st.goal)) return false;
  const r = device.reminder || {};
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(r.time || '18:00');
  const target = m ? Number(m[1]) * 60 + Number(m[2]) : 1080;
  if (now.minutes < target || now.minutes >= target + 120) return false;
  if (device.lastStreakWarnDate === now.date) return false;
  return true;
}

module.exports = {
  PROJECT_ID, TZ, serviceAccount, serverReady,
  verifyFirebaseIdToken, verifyGithubOidc,
  listPushDevices, listAllPushDevices, patchDevice, deleteDevice,
  sendPush, spNow, reminderDue, streakWarnDue,
  fsFetch, decodeFields, encodeFields,
};
