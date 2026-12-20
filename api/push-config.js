// Config publica do push: a chave VAPID e publica por desenho.
// serverReady=false -> app mostra "falta ativar no servidor" sem fingir sucesso.
const { serverReady } = require('../lib/pushServer');

module.exports = async (req, res) => {
  if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'method' });
  return res.status(200).json({
    ok: true,
    vapidPublicKey: process.env.FIREBASE_VAPID_PUBLIC_KEY || '',
    serverReady: serverReady(),
  });
};
