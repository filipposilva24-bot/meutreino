// Verificador do lembrete de treino. Chamado de hora em hora pelo GitHub
// Actions (identidade OIDC verificada, sem segredo no repo) e 1x/dia as
// 18h de Sao Paulo pelo cron da Vercel (Bearer CRON_SECRET, se configurado).
// Envia no maximo 1 lembrete por aparelho por dia (lastSentDate).
const { serverReady, verifyGithubOidc, listAllPushDevices, patchDevice, deleteDevice, sendPush, spNow, reminderDue, streakWarnDue } = require('../lib/pushServer');

async function authorized(req) {
  const auth = String(req.headers.authorization || '');
  if (auth.indexOf('Bearer ') !== 0) return false;
  const token = auth.slice(7);
  if (process.env.CRON_SECRET && token === process.env.CRON_SECRET) return true;
  try { await verifyGithubOidc(token); return true; } catch (e) { return false; }
}

module.exports = async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ ok: false, error: 'method' });
  if (!serverReady()) return res.status(503).json({ ok: false, error: 'servidor_nao_configurado' });
  if (!(await authorized(req))) return res.status(401).json({ ok: false, error: 'nao_autorizado' });
  try {
    const now = spNow(new Date());
    const devices = await listAllPushDevices();
    let sent = 0, due = 0;
    for (const d of devices) {
      if (d.token && streakWarnDue(d, now)) {
        const left = Math.max(1, Number(d.streak.goal) - Number(d.streak.doneDays || 0));
        const r = await sendPush(d.token, 'Sua sequencia esta em risco', 'Faltam ' + left + ' dia(s) de treino para bater a meta da semana. Bora nao quebrar?');
        if (r.ok) { sent++; await patchDevice(d.uid, d._id, { lastStreakWarnDate: now.date }).catch(() => {}); }
        continue;
      }
      if (!d.token || !reminderDue(d, now)) continue;
      due++;
      const r = await sendPush(d.token, 'Hora do treino', 'Hoje e dia de treino na sua ficha. Bora?');
      if (r.ok) {
        sent++;
        await patchDevice(d.uid, d._id, { lastSentDate: now.date }).catch(() => {});
      } else if (r.unregistered) {
        await deleteDevice(d.uid, d._id).catch(() => {});
      }
    }
    return res.status(200).json({ ok: true, checked: devices.length, due, sent, spDate: now.date });
  } catch (e) {
    return res.status(502).json({ ok: false, error: 'verificacao_indisponivel' });
  }
};
