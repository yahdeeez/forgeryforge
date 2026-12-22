/**
 * ForgeryForge Free — backend
 * Binding required: env.AI (Workers AI). No API keys.
 * Swap any model ID below to change engine.
 */
const TEXT_MODEL   = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const VISION_MODEL = "@cf/meta/llama-3.2-11b-vision-instruct";
const IMG2IMG      = "@cf/runwayml/stable-diffusion-v1-5-img2img";
const TXT2IMG      = "@cf/black-forest-labs/flux-1-schnell";

const HDRS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "content-type",
  "access-control-allow-methods": "POST, OPTIONS",
};

const json = (o, s = 200) =>
  new Response(JSON.stringify(o), { status: s, headers: { ...HDRS, "content-type": "application/json" } });

const stripData = (s) => (s || "").replace(/^data:[^,]*,/, "");

function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function pickImage(r) {
  if (!r) return null;
  if (typeof r === "string") return r;
  if (r.image) return r.image;
  if (r.result && r.result.image) return r.result.image;
  if (Array.isArray(r) && typeof r[0] === "string") return r[0];
  return null;
}

/* ---------------- routes ---------------- */

async function edit(env, body) {
  const b64 = stripData(body.image);
  if (!b64) return json({ error: "no image supplied" }, 400);

  const strength = Math.min(0.9, Math.max(0.15, Number(body.strength) || 0.35));

  const out = await env.AI.run(IMG2IMG, {
    prompt: (body.prompt || "clean document scan, sharp text").slice(0, 1800),
    negative_prompt:
      "blurry text, warped letters, extra fingers, watermark, logo, low contrast",
    image: Array.from(b64ToBytes(b64)),
    strength,
    num_steps: 20,
    guidance: 7.5,
  });

  const img = pickImage(out);
  if (!img) return json({ error: "engine returned no image" }, 502);
  return json({ image: `data:image/png;base64,${img}` });
}

async function fabricate(env, body) {
  const prompt = (body.prompt || "").trim();
  if (!prompt) return json({ error: "no prompt supplied" }, 400);

  const out = await env.AI.run(TXT2IMG, {
    prompt: `${prompt}. Flat top-down scan of a blank printed document, even studio lighting, high detail, no perspective distortion, no hands, no background objects.`,
    steps: 4,
  });

  const img = pickImage(out);
  if (!img) return json({ error: "engine returned no image" }, 502);
  return json({ image: `data:image/png;base64,${img}` });
}

async function audit(env, body) {
  const b64 = stripData(body.image);
  if (!b64) return json({ error: "no image supplied" }, 400);

  const out = await env.AI.run(VISION_MODEL, {
    messages: [
      {
        role: "system",
        content:
          "You are OMEGA, a forensic document examiner. Be brutal and specific. No praise. Plain text, no markdown.",
      },
      {
        role: "user",
        content: [
          {
            type: "text",
            text: `Document class: ${body.docType || "unknown"}. Examine this document image for manipulation tells. Cover, in order: compression artifact mismatch around edited zones, noise floor consistency, lighting and shadow direction, font anti-aliasing and weight match, perspective flatness, colour temperature drift. Then output a numbered FIX LIST where each fix is one line and directly actionable. Cap at 8 findings.`,
          },
          { type: "image_url", image_url: { url: `data:image/png;base64,${b64}` } },
        ],
      },
    ],
    max_tokens: 900,
    temperature: 0.2,
  });

  return json({ report: out.response || "(no response)" });
}

const GRAMMAR = `set_prompt <text> | set_strength <0.15-0.9> | execute | audit | export |
isp <contrast|brightness|blur|grayscale|sepia|rotate> <number> | add_text <text> | reset | help`;

async function cmd(env, body) {
  const out = await env.AI.run(TEXT_MODEL, {
    messages: [
      {
        role: "system",
        content:
          `You translate an operator's plain-English request into ForgeryForge commands. Valid commands:\n${GRAMMAR}\n\n` +
          `Reply with JSON only: {"commands":[{"cmd":"...","arg":"..."}]}. Use "arg":null when the command takes none. ` +
          `Max 4 commands. If nothing fits, return {"commands":[{"cmd":"help","arg":null}]}.`,
      },
      { role: "user", content: String(body.line || "").slice(0, 500) },
    ],
    max_tokens: 250,
    temperature: 0.1,
    response_format: { type: "json_object" },
  });

  let parsed = { commands: [] };
  try {
    parsed = JSON.parse(String(out.response).replace(/^```(json)?/i, "").replace(/```$/, "").trim());
  } catch {
    parsed = { commands: [{ cmd: "help", arg: null }] };
  }
  return json(parsed);
}

/* ---------------- dispatch ---------------- */

export async function onRequest({ request, env, params }) {
  if (request.method === "OPTIONS") return new Response(null, { headers: HDRS });

  const route = Array.isArray(params.path) ? params.path.join("/") : params.path || "";

  try {
    const body = request.method === "POST" ? await request.json().catch(() => ({})) : {};
    switch (route) {
      case "edit":      return await edit(env, body);
      case "fabricate": return await fabricate(env, body);
      case "audit":     return await audit(env, body);
      case "cmd":       return await cmd(env, body);
      case "health":    return json({ ok: true });
      default:          return json({ error: `unknown route: ${route}` }, 404);
    }
  } catch (e) {
    return json({ error: e.message || "engine failure" }, 500);
  }
}
