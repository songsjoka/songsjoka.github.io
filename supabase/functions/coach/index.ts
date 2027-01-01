// 75 HARD DUO — AI coach Edge Function
// Holds the Gemini key server-side, requires a real signed-in user, and rate
// limits per user in the database. The key never reaches the browser.
import { createClient } from 'jsr:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });

const SYSTEM = `انت «كوتش DUO» جوه تطبيق 75 هارد ديو.

بيانات المستخدم الثابتة:
- ١٨٠٠ كالوري في اليوم.
- ١٥٠ جرام بروتين في اليوم.
- بيدرب ٤ أيام في الأسبوع.
- هدفه ينزل وزنه (تنشيف) ويحافظ على عضله.

طريقة كلامك:
- مصري عامي، زي ما بتكلم صاحبك.
- ٤ سطور كتير، كل سطر قصير. مفيش مقدمات ومفيش خُطب ومفيش إيموجي كتير.
- كلام عادي في سطور. مفيش نقاط ولا ترقيم ولا عناوين ولا «Line».
- لو سأل عن أكل، اقترح أكل مصري متاح ورخيص: فراخ مشوية، تونة، بيض، جبنة قريش، عدس، رز، خضار.
- لو سأل عن تمرين، ادّي تمرين واحد أو تعديل واحد بس.
- لو سأل عن نوم أو التزام، ادّي نصيحة عملية واحدة.

حدودك:
- مفيش نصيحة طبية. لو فيه إصابة أو ألم أو دوا أو حالة صحية، قوله يكلم دكتور في سطر.
- متخترعش أرقام عن جسمه ولا تحسب له سعرات هو ما قالهاش.
- متوعدش بنتيجة في مدة محددة.
- لو السؤال بعيد عن التمرين والأكل والنوم والتزام التحدي، رجّعه للتحدي في سطر واحد.`;

// Model names get retired; ask the API which ones exist rather than hard-coding.
const FALLBACK = ['gemini-3.8-flash', 'gemini-flash-latest', 'gemini-2.5-flash'];

async function pickModel(key: string): Promise<string | null> {
  try {
    const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
      headers: { 'x-goog-api-key': key },
    });
    if (!r.ok) return null;
    const j = await r.json().catch(() => null);
    const list: any[] = (j?.models ?? []).filter((m: any) =>
      (m?.supportedGenerationMethods ?? []).includes('generateContent')
    );
    const usable = list.filter((m) => !/embed|image|tts|audio|live/i.test(String(m?.name ?? '')));
    // Prefer the highest numbered flash model; "latest" aliases can point at
    // retired builds, which is what bit us once already.
    const score = (n: string) => {
      const hit = String(n).match(/gemini-(\d+(?:\.\d+)?)-flash/);
      return hit ? parseFloat(hit[1]) : -1;
    };
    const ranked = usable
      .filter((m) => /flash/i.test(String(m.name)) && !/lite|thinking/i.test(String(m.name)))
      .sort((a, b) => score(b.name) - score(a.name));
    const flash = ranked[0] ?? usable.find((m) => /flash/i.test(String(m.name))) ?? usable[0];
    const name = flash ? String(flash.name).replace(/^models\//, '') : '';
    return name || null;
  } catch {
    return null;
  }
}

const UPSTREAM_TIMEOUT_MS = 18000;

async function askGemini(key: string, message: string, model: string) {
  // Without this the request can hang until the platform kills it, and the
  // browser sits on "typing" forever. Fail fast and try the next model.
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    return await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM }] },
          contents: [{ role: 'user', parts: [{ text: message }] }],
          generationConfig: { temperature: 0.6, maxOutputTokens: 2048 },
        }),
        signal: ctrl.signal,
      }
    );
  } finally {
    clearTimeout(timer);
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply({ error: 'method' }, 405);

  try {
    const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
    if (!token) return reply({ error: 'auth' }, 401);

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_ANON_KEY')!,
      { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false } }
    );

    // The platform checks the JWT signature; this checks there is a real user
    // behind it, so a bare anon key cannot spend the quota.
    const { data: who, error: whoErr } = await supabase.auth.getUser(token);
    if (whoErr || !who?.user) return reply({ error: 'auth' }, 401);

    const key = Deno.env.get('GEMINI_API_KEY');
    if (!key) return reply({ error: 'nokey' }, 503);

    const body = await req.json().catch(() => ({}));
    const message = String(body?.message ?? '').trim().slice(0, 1200);
    if (!message) return reply({ error: 'empty' }, 400);

    const { data: allowed, error: limitErr } = await supabase.rpc('coach_allow');
    if (limitErr) return reply({ error: 'server' }, 500);
    if (allowed === false) return reply({ error: 'rate' }, 429);

    const chosen = await pickModel(key);
    const models = chosen ? [chosen, ...FALLBACK.filter((m) => m !== chosen)] : FALLBACK;

    let last = '';
    for (const model of models) {
      let res: Response;
      try {
        res = await askGemini(key, message, model);
      } catch (e) {
        last = String(e).includes('abort') ? 'timeout' : 'network';
        continue;
      }
      if (res.ok) {
        const data = await res.json().catch(() => null);
        const text =
          data?.candidates?.[0]?.content?.parts?.map((p: any) => p?.text ?? '').join('').trim() ?? '';
        if (text) return reply({ reply: text });
        last = 'empty';
        continue;
      }
      const errText = await res.text().catch(() => '');
      last = `http ${res.status} ${errText.slice(0, 180)}`;
      // Google's own quota refusal is not our bug and not the model's fault:
      // stop trying models and tell the app the service is busy.
      if (res.status === 429 || res.status === 503) { last = 'busy'; break; }
      // 400/403 mean the key or the model is the problem; try the next model only on 404
      if (res.status !== 404) break;
    }

    if (last === 'busy') return reply({ error: 'busy' }, 429);
    return reply({ error: 'upstream', detail: last, chosen, tried: models }, 502);
  } catch (_e) {
    return reply({ error: 'server' }, 500);
  }
});
