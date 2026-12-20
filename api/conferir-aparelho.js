// Conferência por foto do aparelho — requer GEMINI_API_KEY (mesma do Nutri Coach).
// A foto é analisada e descartada: nada é salvo no servidor.
// Sem a chave, responde 503 e o app avisa honestamente (nunca inventa análise).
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
          signal: AbortSignal.timeout(45000),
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

function texto(v, max) { return String(v == null ? '' : v).trim().slice(0, max || 300); }
function lista(v) {
  if (!Array.isArray(v)) return [];
  return v.map(x => texto(x, 220)).filter(Boolean).slice(0, 5);
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'method' });
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return res.status(503).json({ ok: false, error: 'ia_nao_configurada' });

  const { image, contexto } = req.body || {};
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(image || '');
  if (!match) return res.status(400).json({ ok: false, error: 'imagem_invalida' });
  if (match[2].length > 4_500_000) return res.status(413).json({ ok: false, error: 'imagem_grande' });

  const ctx = contexto || {};
  const exercicio = texto(ctx.exercicio, 120) || 'não informado';
  const grupo = texto(ctx.grupo, 60);
  const seriesReps = texto(ctx.seriesReps, 60);
  const limitacao = texto(ctx.limitacao, 80);

  const prompt = `Você é um treinador experiente analisando UMA foto tirada numa academia, em português brasileiro, de forma curta e prática para ler no celular antes de começar a série.

Contexto da ficha do aluno:
- Exercício da ficha: ${exercicio}${grupo ? ` (grupo: ${grupo})` : ''}${seriesReps ? `, ${seriesReps}` : ''}
- Limitação física cadastrada: ${limitacao && limitacao !== 'nenhuma' ? limitacao : 'nenhuma informada'}

Analise SOMENTE o que é visível na foto. Nunca invente regulagem, postura ou carga que não dá para ver. Foto parada confere aparelho, regulagem e postura num instante — não o movimento inteiro; deixe isso claro se fizer uma observação de execução.

Se a foto NÃO mostrar um aparelho de musculação/exercício, estiver ilegível, escura ou cortada demais para identificar, responda fotoValida=false, explique em motivoFotoInvalida o que faltou e em ajustes peça uma nova foto indicando o melhor ângulo (ex.: de lado, aparelho inteiro no enquadramento, com o aluno posicionado). Nesse caso deixe os demais campos vazios.

Se a foto for válida:
- aparelho: nome do aparelho identificado (ex.: "Leg Press 45°", "Puxada alta na polia").
- bateComFicha: "sim" se o aparelho serve para o exercício da ficha, "nao" se é outro aparelho/exercício, "incerto" se não dá para ter certeza. Se for "nao", diga em ajustes qual aparelho procurar.
- regulagem: itens visíveis ou a conferir antes de começar (altura do banco/encosto, pegada, posição dos pés/joelhos, trava/pino de segurança, amplitude inicial). Só afirme o que está visível; o que não aparece, formule como "confira ...".
- postura: observações da postura visível na foto (costas apoiadas, ombros, alinhamento de joelhos/cotovelos, pescoço). Se o aluno não aparece na foto, diga isso e oriente a posição inicial correta em 1-2 itens.
- ajustes: lista curta e acionável do que ajustar ANTES de começar, em ordem de importância.
- confianca: "alta", "media" ou "baixa", conforme a clareza da foto.
- alerta: só preencha se houver risco visível (trava não acionada, carga claramente excessiva, postura com risco para a limitação cadastrada) ou se a limitação cadastrada exigir cuidado neste aparelho; senão deixe "".
- Considere a limitação cadastrada nas orientações quando ela existir. Nunca diagnostique lesão nem prescreva tratamento. Se houver sinal de dor/risco, oriente parar e falar com o professor da academia.

Responda SOMENTE com JSON válido, sem markdown, neste formato:
{"fotoValida": true, "motivoFotoInvalida": "", "aparelho": "...", "bateComFicha": "sim|nao|incerto", "regulagem": ["..."], "postura": ["..."], "ajustes": ["..."], "confianca": "alta|media|baixa", "alerta": ""}`;

  try {
    const raw = await callGemini(apiKey, [
      { text: prompt },
      { inline_data: { mime_type: match[1], data: match[2] } },
    ]);
    const jsonText = raw.replace(/```json|```/g, '').trim();
    const start = jsonText.indexOf('{');
    const end = jsonText.lastIndexOf('}');
    if (start < 0 || end <= start) throw new Error('resposta_invalida');
    const p = JSON.parse(jsonText.slice(start, end + 1));

    const fotoValida = p.fotoValida !== false;
    const bate = ['sim', 'nao', 'incerto'].includes(p.bateComFicha) ? p.bateComFicha : 'incerto';
    const confianca = ['alta', 'media', 'baixa'].includes(p.confianca) ? p.confianca : 'media';

    return res.status(200).json({
      ok: true,
      fotoValida,
      motivoFotoInvalida: fotoValida ? '' : (texto(p.motivoFotoInvalida, 300) || 'Não consegui identificar um aparelho nesta foto.'),
      aparelho: fotoValida ? texto(p.aparelho, 160) : '',
      bateComFicha: bate,
      regulagem: fotoValida ? lista(p.regulagem) : [],
      postura: fotoValida ? lista(p.postura) : [],
      ajustes: lista(p.ajustes),
      confianca,
      alerta: texto(p.alerta, 300),
    });
  } catch (e) {
    return res.status(502).json({ ok: false, error: 'ia_indisponivel' });
  }
};
