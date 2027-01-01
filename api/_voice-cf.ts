// Passes the voice assistant's calls on to Cloudflare Workers AI, which does not accept them
// straight from a web page. The viewer's own token comes with each call and is not kept or logged.
// Only the three things the assistant does can be asked for.
const API = 'https://api.cloudflare.com/client/v4/accounts';
const MODEL = /^@(cf|hf)\/[\w-]+\/[\w.-]+$/;

export async function voiceCf(request: Request): Promise<Response> {
  const auth = request.headers.get('authorization') ?? '';
  const body = (await request.json().catch(() => null)) as { account?: string; step?: string; model?: string; input?: Record<string, unknown> } | null;
  const { account, step, input } = body ?? {};
  if (!/^Bearer \S+$/.test(auth) || !/^[a-f0-9]{32}$/i.test(account ?? '') || !input) return Response.json({ error: 'Check the Cloudflare account ID and token' }, { status: 400 });

  let path: string;
  let send: Record<string, unknown> = input;
  if (step === 'stt') path = 'run/@cf/openai/whisper-large-v3-turbo';
  else if (step === 'tts') path = 'run/@cf/deepgram/aura-2-en';
  else if (step === 'chat' && MODEL.test(body?.model ?? '')) {
    path = 'v1/chat/completions';
    send = { ...input, model: body!.model };
  } else return Response.json({ error: 'Unknown request' }, { status: 400 });

  const res = await fetch(`${API}/${account}/ai/${path}`, {
    method: 'POST',
    headers: { Authorization: auth, 'Content-Type': 'application/json' },
    body: JSON.stringify(send),
    signal: AbortSignal.timeout(45_000),
  });
  return new Response(res.body, {
    status: res.status,
    headers: { 'Content-Type': res.headers.get('content-type') ?? 'application/json', 'Cache-Control': 'no-store' },
  });
}
