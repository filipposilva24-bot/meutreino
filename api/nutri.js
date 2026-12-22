// Nutri Coach IA — requer GEMINI_API_KEY nas variáveis de ambiente da Vercel.
// Sem a chave, responde 503 e o app avisa que a IA não está configurada
// (nunca inventa macros).
const MODELS = ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-2.5-flash-lite'];

async function callGemini(apiKey, parts) {
  let lastError = null;
  for (const model of MODELS) {
    try {
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
          body: JSON.stringify({ contents: [{ parts }] }),
          signal: AbortSignal.timeout(40000),
        }
      );
      if (!resp.ok) { lastError = new Error('gemini_' + resp.status); continue; }
      const data = await resp.json();
      const text = data?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
      if (text) return text;
      lastError = new Error('gemini_empty');
    } catch (e) { lastError = e; }
  }
  throw lastError || new Error('gemini_failed');
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'method' });
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return res.status(503).json({ ok: false, error: 'ia_nao_configurada' });

  const { type, text, image, images, dates, diet } = req.body || {};
  try {
    if (type === 'chat') {
      const prompt = `Você é o Nutri Coach, um assistente de nutrição esportiva em português brasileiro. Responda de forma curta, prática e segura, sem diagnosticar doenças. Contexto do plano do usuário: ${JSON.stringify(diet || {})}. Pergunta: ${String(text || '').slice(0, 1000)}`;
      const reply = await callGemini(apiKey, [{ text: prompt }]);
      return res.status(200).json({ ok: true, reply: reply.trim() });
    }
    if (type === 'photo' || type === 'barcode') {
      const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(image || '');
      if (!match) return res.status(400).json({ ok: false, error: 'imagem_invalida' });
      if (match[2].length > 6_000_000) return res.status(413).json({ ok: false, error: 'imagem_grande' });
      const prompt = type === 'photo'
        ? 'Analise a foto deste prato. Estime calorias, proteína (g) e carboidratos (g) da porção visível. Responda SOMENTE com JSON válido: {"kcal": numero, "prot": numero, "carb": numero, "description": "descricao curta do prato em portugues"}'
        : 'Leia o rótulo/código de barras deste produto alimentício. Informe calorias, proteína (g) e carboidratos (g) por porção indicada no rótulo. Responda SOMENTE com JSON válido: {"kcal": numero, "prot": numero, "carb": numero, "description": "nome do produto e porcao em portugues"}';
      const raw = await callGemini(apiKey, [
        { text: prompt },
        { inline_data: { mime_type: match[1], data: match[2] } },
      ]);
      const jsonText = raw.replace(/```json|```/g, '').trim();
      const parsed = JSON.parse(jsonText);
      return res.status(200).json({
        ok: true,
        kcal: Math.round(Number(parsed.kcal) || 0),
        prot: Math.round(Number(parsed.prot) || 0),
        carb: Math.round(Number(parsed.carb) || 0),
        description: String(parsed.description || 'Análise concluída.').slice(0, 300),
      });
    }
    if (type === 'evolucao') {
      const imgs = (Array.isArray(images) ? images : []).slice(0, 2).map((im) => {
        const m = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(im || '');
        if (!m || m[2].length > 3_000_000) return null;
        return { inline_data: { mime_type: m[1], data: m[2] } };
      });
      if (imgs.length < 2 || imgs.some((x) => !x)) return res.status(400).json({ ok: false, error: 'imagens_invalidas' });
      const prompt = 'Compare estas duas fotos de evolucao corporal da mesma pessoa, a primeira de ' + String((dates || [])[0] || 'antes').slice(0, 20) + ' e a segunda de ' + String((dates || [])[1] || 'depois').slice(0, 20) + '. Descreva em portugues, curto e honesto, mudancas visiveis de definicao/volume/postura. Se luz, pose ou angulo impedirem comparar, diga isso. Nao estime percentual de gordura nem faca diagnostico.';
      const reply = await callGemini(apiKey, [{ text: prompt }].concat(imgs));
      return res.status(200).json({ ok: true, reply: reply.trim().slice(0, 1200) });
    }
    return res.status(400).json({ ok: false, error: 'tipo_invalido' });
  } catch (e) {
    return res.status(502).json({ ok: false, error: 'ia_indisponivel' });
  }
};
