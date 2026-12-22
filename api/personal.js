// Personal na nuvem: o servidor (conta de servico) guarda o vinculo
// personal<->aluno em personalLinks. Cliente nunca le a colecao direto:
// cada acao exige ID token Firebase e so devolve o que e do dono/aluno.
const crypto = require('crypto');
const { serverReady, verifyFirebaseIdToken, fsFetch, decodeFields, encodeFields } = require('../lib/pushServer');

function linkId(personalUid, studentEmail) {
  return crypto.createHash('sha256').update(personalUid + '|' + studentEmail.toLowerCase()).digest('hex').slice(0, 40);
}
async function listLinks() {
  const data = await fsFetch('/personalLinks?pageSize=200');
  return ((data && data.documents) || []).map((d) => Object.assign({ _id: d.name.split('/').pop() }, decodeFields(d.fields)));
}
async function saveLink(id, fields) {
  return fsFetch('/personalLinks/' + encodeURIComponent(id), {
    method: 'PATCH',
    body: JSON.stringify({ fields: encodeFields(fields) }),
  });
}
function cleanHistory(h) {
  return (Array.isArray(h) ? h : []).slice(-30).map((x) => ({
    date: String(x.date || '').slice(0, 20), ts: Number(x.ts) || 0,
    day: String(x.day || '').slice(0, 60), duration: Number(x.duration) || 0,
    kcal: Number(x.kcal) || 0, maxWeight: Number(x.maxWeight) || 0,
  }));
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'method' });
  if (!serverReady()) return res.status(503).json({ ok: false, error: 'servidor_nao_configurado' });
  const auth = String(req.headers.authorization || '');
  if (auth.indexOf('Bearer ') !== 0) return res.status(401).json({ ok: false, error: 'nao_autorizado' });
  let user;
  try { user = await verifyFirebaseIdToken(auth.slice(7)); user.uid = user.sub || user.user_id; } catch (e) { return res.status(401).json({ ok: false, error: 'nao_autorizado' }); }
  const { action, studentEmail, workout, studentName, history } = req.body || {};
  try {
    if (action === 'publish') {
      const email = String(studentEmail || '').trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ ok: false, error: 'email_invalido' });
      const w = String(workout || '');
      if (!w || w.length > 200000) return res.status(400).json({ ok: false, error: 'ficha_invalida' });
      JSON.parse(w);
      const id = linkId(user.uid, email);
      const existing = (await listLinks()).find((l) => l._id === id) || {};
      await saveLink(id, Object.assign({}, existing, {
        personalUid: user.uid, personalEmail: user.email || '', studentEmail: email,
        studentName: String(studentName || '').slice(0, 80), workout: w, updatedAt: Date.now(),
      }));
      return res.status(200).json({ ok: true });
    }
    if (action === 'fetchMine') {
      const mine = (await listLinks()).filter((l) => l.studentEmail === String(user.email || '').toLowerCase())
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
      if (!mine) return res.status(200).json({ ok: true, link: null });
      return res.status(200).json({ ok: true, link: { workout: mine.workout, personalEmail: mine.personalEmail, updatedAt: mine.updatedAt } });
    }
    if (action === 'progress') {
      const mine = (await listLinks()).filter((l) => l.studentEmail === String(user.email || '').toLowerCase())
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
      if (!mine) return res.status(200).json({ ok: true, link: null });
      await saveLink(mine._id, Object.assign({}, mine, { progress: cleanHistory(history), progressUpdatedAt: Date.now() }));
      return res.status(200).json({ ok: true });
    }
    if (action === 'studentProgress') {
      const email = String(studentEmail || '').trim().toLowerCase();
      const mine = (await listLinks()).find((l) => l.personalUid === user.uid && l.studentEmail === email);
      if (!mine) return res.status(200).json({ ok: true, link: null });
      return res.status(200).json({ ok: true, link: { progress: mine.progress || [], updatedAt: mine.updatedAt } });
    }
    return res.status(400).json({ ok: false, error: 'acao_invalida' });
  } catch (e) {
    return res.status(502).json({ ok: false, error: 'personal_indisponivel' });
  }
};
