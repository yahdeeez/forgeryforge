const TEXT_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const VISION_MODEL = "@cf/meta/llama-3.2-11b-vision-instruct";
const IMG2IMG = "@cf/runwayml/stable-diffusion-v1-5-img2img";
const TXT2IMG = "@cf/black-forest-labs/flux-1-schnell";

const NEGATIVE_PROMPT =
  "blurry text, warped letters, extra fingers, watermark, logo, low contrast";

const ALLOWED_COMMANDS = new Set([
  "set_prompt",
  "set_strength",
  "execute",
  "audit",
  "export",
  "isp",
  "add_text",
  "fabricate",
  "reset",
  "help",
]);

const CMD_SYSTEM_PROMPT = `You are the command parser for DOCLAB, a terminal-based document and image processing workstation.
Convert the user's input line into a JSON object with a single key "commands" containing an ordered array of command objects.

Each command object must have:
- "cmd": one of "set_prompt", "set_strength", "execute", "audit", "export", "isp", "add_text", "fabricate", "reset", "help"
- "arg": string or number argument (omit or use "" if not needed)

Command definitions:
- set_prompt: arg = prompt string for image-to-image editing
- set_strength: arg = number between 0.15 and 0.9
- execute: run img2img edit on the current canvas using the active prompt and strength (no arg)
- audit: inspect the current canvas with the vision model; arg = docType string (e.g. "invoice", "id card", "contract", "receipt", "general")
- export: arg = "png" or "print" (default "png")
- isp: adjust canvas filters; arg = preset ("enhance", "bw", "sepia", "bright", "dark", "blur", "rotate90", "rotate180", "reset") OR comma-separated key=value pairs using keys contrast, brightness, blur, grayscale, sepia, rotate
- add_text: add a text layer onto the canvas; arg = text string
- fabricate: generate a brand new image from text; arg = image generation prompt string
- reset: reset canvas filters to defaults; arg = "" (or "all" to also clear text layers)
- help: toggle the help overlay (no arg)

Rules:
- Reply with valid JSON ONLY. No markdown fences, no commentary.
- Always follow this schema: {"commands":[{"cmd":"...","arg":"..."}]}
- If the request is ambiguous or unrecognized, return {"commands":[{"cmd":"help"}]}.`;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function parseDataUrl(dataUrl) {
  if (typeof dataUrl !== "string") return null;
  const match = dataUrl.match(/^data:([^;,]+);base64,(.+)$/s);
  if (!match) return null;
  return {
    mime: match[1],
    base64: match[2].replace(/\s+/g, ""),
  };
}

function detectMimeFromBase64(b64) {
  if (b64.startsWith("iVBOR")) return "image/png";
  if (b64.startsWith("/9j/")) return "image/jpeg";
  if (b64.startsWith("UklGR")) return "image/webp";
  if (b64.startsWith("R0lGOD")) return "image/gif";
  return "image/png";
}

function detectMimeFromBytes(bytes) {
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "image/png";
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  return "image/png";
}

function bytesToBase64(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, chunk);
  }
  return btoa(binary);
}

async function outputToDataUrl(result) {
  if (!result) {
    throw new Error("Model returned an empty image response.");
  }

  if (typeof result === "string") {
    if (result.startsWith("data:image/")) return result;
    const mime = detectMimeFromBase64(result);
    return `data:${mime};base64,${result}`;
  }

  if (typeof result === "object" && typeof result.image === "string") {
    if (result.image.startsWith("data:image/")) return result.image;
    const mime = detectMimeFromBase64(result.image);
    return `data:${mime};base64,${result.image}`;
  }

  let buffer;
  if (result instanceof ReadableStream) {
    buffer = await new Response(result).arrayBuffer();
  } else if (result instanceof ArrayBuffer) {
    buffer = result;
  } else if (ArrayBuffer.isView(result)) {
    buffer = result.buffer.slice(
      result.byteOffset,
      result.byteOffset + result.byteLength
    );
  } else {
    throw new Error("Unsupported image output format from Workers AI.");
  }

  const bytes = new Uint8Array(buffer);
  const mime = detectMimeFromBytes(bytes);
  return `data:${mime};base64,${bytesToBase64(bytes)}`;
}

function clampStrength(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0.55;
  return Math.min(0.9, Math.max(0.15, num));
}

function parseCommands(raw) {
  const fallback = [{ cmd: "help" }];
  if (raw == null) return fallback;

  let parsed = null;

  if (typeof raw === "object") {
    if (raw.response !== undefined) {
      return parseCommands(raw.response);
    }
    parsed = raw;
  } else if (typeof raw === "string") {
    const trimmed = raw
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      const start = trimmed.indexOf("{");
      const end = trimmed.lastIndexOf("}");
      if (start !== -1 && end > start) {
        try {
          parsed = JSON.parse(trimmed.slice(start, end + 1));
        } catch {
          return fallback;
        }
      } else {
        return fallback;
      }
    }
  } else {
    return fallback;
  }

  const list = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.commands)
      ? parsed.commands
      : null;

  if (!list || list.length === 0) return fallback;

  const valid = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const cmd = typeof item.cmd === "string" ? item.cmd.trim().toLowerCase() : "";
    if (!ALLOWED_COMMANDS.has(cmd)) continue;
    const out = { cmd };
    if (item.arg !== undefined && item.arg !== null) {
      out.arg = item.arg;
    }
    valid.push(out);
  }

  return valid.length > 0 ? valid : fallback;
}

async function readJsonBody(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

function resolveRoute(request, params) {
  if (params && params.path) {
    const parts = Array.isArray(params.path) ? params.path : [params.path];
    return parts.filter(Boolean).join("/").toLowerCase();
  }
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");
  const idx = path.indexOf("/api/");
  if (idx !== -1) {
    return path.slice(idx + 5).toLowerCase();
  }
  return "";
}

async function handleEdit(request, env) {
  const body = await readJsonBody(request);
  if (!body) return json({ error: "Invalid JSON body." }, 400);

  const parsed = parseDataUrl(body.image);
  if (!parsed) {
    return json({ error: "Field 'image' must be a base64 data URL." }, 400);
  }

  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (!prompt) {
    return json({ error: "Field 'prompt' is required." }, 400);
  }

  const strength = clampStrength(body.strength);

  const result = await env.AI.run(IMG2IMG, {
    prompt,
    negative_prompt: NEGATIVE_PROMPT,
    image_b64: parsed.base64,
    strength,
    num_steps: 20,
    guidance: 7.5,
  });

  const image = await outputToDataUrl(result);
  return json({ image });
}

async function handleFabricate(request, env) {
  const body = await readJsonBody(request);
  if (!body) return json({ error: "Invalid JSON body." }, 400);

  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (!prompt) {
    return json({ error: "Field 'prompt' is required." }, 400);
  }

  const result = await env.AI.run(TXT2IMG, {
    prompt,
    num_steps: 4,
  });

  const image = await outputToDataUrl(result);
  return json({ image });
}

async function handleAudit(request, env) {
  const body = await readJsonBody(request);
  if (!body) return json({ error: "Invalid JSON body." }, 400);

  const parsed = parseDataUrl(body.image);
  if (!parsed) {
    return json({ error: "Field 'image' must be a base64 data URL." }, 400);
  }

  const docType =
    typeof body.docType === "string" && body.docType.trim()
      ? body.docType.trim()
      : "general document";

  const prompt = [
    `Inspect this ${docType} image and produce a concise technical audit report.`,
    "Cover:",
    "1. Document classification & apparent layout completeness",
    "2. Legibility, sharpness, contrast, glare, skew, or cropping issues",
    "3. Key visible fields/elements (do not invent unreadable values)",
    "4. Visual anomalies, overlays, stamps, redactions, or artifacts",
    "5. Actionable next steps to improve quality",
    "Format as plain structured terminal text with short headings.",
  ].join("\n");

  const result = await env.AI.run(VISION_MODEL, {
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: prompt },
          {
            type: "image_url",
            image_url: { url: body.image },
          },
        ],
      },
    ],
    max_tokens: 768,
  });

  const report =
    typeof result === "string"
      ? result
      : typeof result?.response === "string"
        ? result.response
        : typeof result?.description === "string"
          ? result.description
          : JSON.stringify(result, null, 2);

  return json({ report });
}

async function handleCmd(request, env) {
  const body = await readJsonBody(request);
  if (!body) return json({ error: "Invalid JSON body." }, 400);

  const line = typeof body.line === "string" ? body.line.trim() : "";
  if (!line) {
    return json({ commands: [{ cmd: "help" }] });
  }

  const result = await env.AI.run(TEXT_MODEL, {
    messages: [
      { role: "system", content: CMD_SYSTEM_PROMPT },
      { role: "user", content: line },
    ],
    response_format: { type: "json_object" },
    temperature: 0,
    max_tokens: 512,
  });

  const commands = parseCommands(result);
  return json({ commands });
}

export async function onRequest(context) {
  const { request, env, params } = context;
  const route = resolveRoute(request, params);

  if (route === "health") {
    return json({ ok: true });
  }

  if (request.method !== "POST") {
    if (
      route === "edit" ||
      route === "fabricate" ||
      route === "audit" ||
      route === "cmd"
    ) {
      return json({ error: "Method not allowed. Use POST." }, 405);
    }
    return json({ error: "Not found." }, 404);
  }

  if (!env || !env.AI || typeof env.AI.run !== "function") {
    return json({ error: "Workers AI binding (env.AI) is unavailable." }, 500);
  }

  try {
    switch (route) {
      case "edit":
        return await handleEdit(request, env);
      case "fabricate":
        return await handleFabricate(request, env);
      case "audit":
        return await handleAudit(request, env);
      case "cmd":
        return await handleCmd(request, env);
      default:
        return json({ error: `Unknown API route: /api/${route}` }, 404);
    }
  } catch (err) {
    return json(
      { error: err instanceof Error ? err.message : "Internal AI error." },
      500
    );
  }
}
