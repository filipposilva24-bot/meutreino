// Envia uma notificacao de teste para os aparelhos da conta logada.
// Autenticacao: ID token do Firebase (Authorization: Bearer <idToken>).
const { serverReady, verifyFirebaseIdToken, listPushDevices, deleteDevice, sendPush } = require('../lib/pushServer');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'method' });
  if (!serverReady()) return res.status(503).json({ ok: false, error: 'servidor_nao_configurado' });
  const auth = String(req.headers.authorization || '');
  if (auth.indexOf('Bearer ') !== 0) return res.status(401).json({ ok: false, error: 'sem_login' });
  let uid;
  try {
    uid = (await verifyFirebaseIdToken(auth.slice(7))).sub;
  } catch (e) {
    return res.status(401).json({ ok: false, error: 'login_invalido' });
  }
  try {
    const deviceId = (req.body && req.body.deviceId) || '';
    let devices = await listPushDevices(uid);
    if (deviceId) devices = devices.filter((d) => d._id === deviceId);
    devices = devices.filter((d) => d.token);
    if (!devices.length) return res.status(404).json({ ok: false, error: 'nenhum_aparelho_registrado' });
    let sent = 0;
    for (const d of devices) {
      const r = await sendPush(d.token, 'MeuTreino', 'Teste de notificacao: push funcionando neste aparelho.');
      if (r.ok) sent++;
      else if (r.unregistered) await deleteDevice(uid, d._id).catch(() => {});
    }
    if (!sent) return res.status(502).json({ ok: false, error: 'envio_falhou' });
    return res.status(200).json({ ok: true, sent });
  } catch (e) {
    return res.status(502).json({ ok: false, error: 'envio_indisponivel' });
  }
};
