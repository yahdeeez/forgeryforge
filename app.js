(() => {
  const $ = (id) => document.getElementById(id);
  const view = $("view"), stage = $("stage"), empty = $("empty");

  const S = {
    raster: null,
    filters: { contrast: 100, brightness: 100, blur: 0, grayscale: 0, sepia: 0, rotate: 0 },
    layers: [],
    drag: null,
    busy: false,
  };

  /* ---------- helpers ---------- */
  const status = (t, cls = "") => { const s = $("status"); s.textContent = t; s.className = cls; };

  function log(msg, cls = "") {
    const d = document.createElement("div");
    if (cls) d.className = cls;
    d.textContent = msg;
    $("log").appendChild(d);
    $("log").scrollTop = 1e9;
  }

  function blank(w, h) {
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    return c;
  }

  function filterStr(f, scale = 1) {
    return `contrast(${f.contrast}%) brightness(${f.brightness}%) blur(${(f.blur * scale).toFixed(2)}px) grayscale(${f.grayscale}%) sepia(${f.sepia}%)`;
  }

  function paint(ctx, f, scale) {
    const r = S.raster;
    ctx.save();
    ctx.filter = filterStr(f, scale);
    if (f.rotate) {
      ctx.translate(r.width / 2, r.height / 2);
      ctx.rotate((f.rotate * Math.PI) / 180);
      ctx.translate(-r.width / 2, -r.height / 2);
    }
    ctx.drawImage(r, 0, 0);
    ctx.restore();

    for (const L of S.layers) {
      ctx.save();
      ctx.globalAlpha = L.opacity / 100;
      ctx.fillStyle = L.color;
      ctx.font = `${L.size * scale}px ui-monospace, Menlo, monospace`;
      ctx.textBaseline = "top";
      ctx.translate(L.x * scale, L.y * scale);
      ctx.rotate((L.rot * Math.PI) / 180);
      ctx.fillText(L.text, 0, 0);
      ctx.restore();
    }
  }

  function render() {
    if (!S.raster) return;
    view.width = S.raster.width;
    view.height = S.raster.height;
    const ctx = view.getContext("2d");
    ctx.clearRect(0, 0, view.width, view.height);
    paint(ctx, S.filters, 1);
  }

  function load(src) {
    const img = new Image();
    img.onload = () => {
      const cap = 1600;
      const k = Math.min(1, cap / Math.max(img.width, img.height));
      const r = blank(Math.round(img.width * k), Math.round(img.height * k));
      r.getContext("2d").drawImage(img, 0, 0, r.width, r.height);
      S.raster = r;
      S.layers = [];
      S.filters = { contrast: 100, brightness: 100, blur: 0, grayscale: 0, sepia: 0, rotate: 0 };
      syncFilters();
      view.style.display = "block";
      empty.style.display = "none";
      render();
      status("ASSET LOADED");
      log(`asset loaded ${r.width}x${r.height}`, "sys");
    };
    img.onerror = () => { status("LOAD FAILED", "err"); log("could not decode image", "err"); };
    img.src = src;
  }

  /* ---------- api ---------- */
  async function post(path, body) {
    const res = await fetch(`/api/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  function aiInput() {
    const r = S.raster;
    const cap = 768;
    const k = Math.min(1, cap / Math.max(r.width, r.height));
    const snap = (v) => Math.max(64, Math.round((v * k) / 64) * 64);
    const c = blank(snap(r.width), snap(r.height));
    paint(c.getContext("2d"), S.filters, k);
    return c.toDataURL("image/png");
  }

  /* ---------- operations ---------- */
  async function execute() {
    if (!S.raster || S.busy) return;
    S.busy = true; status("GENERATING", "busy");
    log("execute // baking layers", "sys");
    try {
      const data = await post("edit", { image: aiInput(), prompt: $("prompt").value, strength: Number($("strength").value) });
      load(data.image);
      log("edit returned", "sys");
      status("DONE");
    } catch (e) {
      status("FAILED", "err"); log(`edit failed: ${e.message}`, "err");
    } finally { S.busy = false; }
  }

  async function fabricate() {
    if (S.busy) return;
    const p = $("prompt").value.trim();
    if (!p) return log("directive empty — describe the document first", "err");
    S.busy = true; status("FABRICATING", "busy");
    try {
      const d = await post("fabricate", { prompt: p });
      load(d.image);
      status("DONE");
    } catch (e) {
      status("FAILED", "err"); log(`fabricate failed: ${e.message}`, "err");
    } finally { S.busy = false; }
  }

  async function audit() {
    if (!S.raster || S.busy) return;
    S.busy = true; status("AUDITING", "busy");
    $("report").textContent = "scanning…";
    try {
      const d = await post("audit", { image: aiInput(), docType: $("doctype").value });
      $("report").textContent = d.report;
      log("audit complete", "sys");
      status("DONE");
    } catch (e) {
      $("report").textContent = e.message;
      status("FAILED", "err"); log(`audit failed: ${e.message}`, "err");
    } finally { S.busy = false; }
  }

  function stamp() {
    const text = $("t-text").value.trim();
    if (!text || !S.raster) return log("no text to stamp", "err");
    S.layers.push({
      text,
      x: S.raster.width * 0.12,
      y: S.raster.height * 0.12,
      size: Number($("t-size").value),
      opacity: Number($("t-opacity").value),
      color: $("t-color").value,
      rot: Number($("t-rot").value),
    });
    render();
    log(`layer stamped: ${text}`);
  }

  function exportPNG() {
    if (!S.raster) return;
    const c = blank(S.raster.width, S.raster.height);
    paint(c.getContext("2d"), S.filters, 1);
    const a = document.createElement("a");
    a.download = `forge_${Date.now()}.png`;
    a.href = c.toDataURL("image/png");
    a.click();
    log("png exported");
  }

  function printDoc() {
    if (!S.raster) return;
    const c = blank(S.raster.width, S.raster.height);
    paint(c.getContext("2d"), S.filters, 1);
    const w = window.open("", "_blank");
    w.document.write(`<img src="${c.toDataURL("image/png")}" style="width:100%">`);
    w.document.close();
    setTimeout(() => w.print(), 400);
  }

  function reset() {
    S.raster = null; S.layers = [];
    view.style.display = "none"; empty.style.display = "block";
    $("report").textContent = "Awaiting audit.";
    status("IDLE");
    log("workspace wiped", "sys");
  }

  /* ---------- terminal ---------- */
  const CMDS = {
    set_prompt: (a) => { $("prompt").value = a || ""; log(`prompt set`); },
    set_strength: (a) => {
      const v = Math.min(0.9, Math.max(0.15, Number(a) || 0.35));
      $("strength").value = v; $("str-val").textContent = v.toFixed(2); log(`strength ${v}`);
    },
    execute, audit, export: exportPNG, reset,
    fabricate: (a) => { if (a) $("prompt").value = a; fabricate(); },
    isp: (a) => {
      const [k, v] = String(a || "").split(/\s+/);
      if (!k || !(k in S.filters)) return log(`bad isp: ${a}`, "err");
      S.filters[k] = Number(v) || 0;
      const el = $(`f-${k}`);
      if (el) { el.value = S.filters[k]; $(`f-${k}`).previousElementSibling.querySelector("b").textContent = S.filters[k]; }
      render();
    },
    add_text: (a) => { $("t-text").value = a || ""; stamp(); },
    help: () => log("set_prompt / set_strength / execute / audit / export / isp <k> <v> / add_text / fabricate / reset"),
  };

  async function runLine(line) {
    if (!line.trim()) return;
    log(`> ${line}`);
    try {
      const { commands } = await post("cmd", { line });
      for (const c of commands || []) {
        const fn = CMDS[c.cmd];
        if (!fn) { log(`unknown: ${c.cmd}`, "err"); continue; }
        await fn(c.arg);
      }
    } catch (e) { log(`kernel error: ${e.message}`, "err"); }
  }

  /* ---------- wiring ---------- */
  const bind = (id, key, suffix = "") => {
    const el = $(id);
    el.addEventListener("input", () => {
      S.filters[key] = Number(el.value);
      $(`${id}-val`) ? null : null;
      el.previousElementSibling.querySelector("b").textContent = el.value;
      render();
    });
  };

  ["contrast", "brightness", "blur", "grayscale", "sepia", "rotate"].forEach((k) => bind(`f-${k}`, k));

  function syncFilters() {
    for (const k in S.filters) {
      const el = $(`f-${k}`);
      if (!el) continue;
      el.value = S.filters[k];
      el.previousElementSibling.querySelector("b").textContent = S.filters[k];
    }
  }

  ["size", "opacity", "rot"].forEach((k) => {
    $(`t-${k}`).addEventListener("input", (e) => {
      e.target.previousElementSibling.querySelector("b").textContent = e.target.value;
    });
  });

  $("strength").addEventListener("input", (e) => { $("str-val").textContent = Number(e.target.value).toFixed(2); });

  $("file").addEventListener("change", (e) => { const f = e.target.files[0]; if (f) load(URL.createObjectURL(f)); });
  const drop = $("drop");
  drop.addEventListener("click", () => $("file").click());
  drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", (e) => {
    e.preventDefault(); drop.classList.remove("over");
    const f = e.dataTransfer.files[0];
    if (f) load(URL.createObjectURL(f));
  });

  $("btn-exec").addEventListener("click", execute);
  $("btn-fabricate").addEventListener("click", fabricate);
  $("btn-audit").addEventListener("click", audit);
  $("btn-text").addEventListener("click", stamp);
  $("btn-png").addEventListener("click", exportPNG);
  $("btn-print").addEventListener("click", printDoc);
  $("btn-reset").addEventListener("click", reset);
  $("btn-help").addEventListener("click", () => $("help").classList.add("on"));
  $("btn-close").addEventListener("click", () => $("help").classList.remove("on"));

  $("cmd").addEventListener("keydown", (e) => {
    if (e.key === "Enter") { runLine(e.target.value); e.target.value = ""; }
  });
  window.addEventListener("keydown", (e) => {
    if (e.key === "F1") { e.preventDefault(); $("help").classList.add("on"); }
    if (e.key === "Escape") $("help").classList.remove("on");
  });

  // layer dragging
  view.addEventListener("pointerdown", (e) => {
    if (!S.raster || !S.layers.length) return;
    const r = view.getBoundingClientRect();
    const sx = S.raster.width / r.width;
    const x = (e.clientX - r.left) * sx, y = (e.clientY - r.top) * sx;
    for (let i = S.layers.length - 1; i >= 0; i--) {
      const L = S.layers[i];
      const w = L.text.length * L.size * 0.62, h = L.size * 1.2;
      if (x >= L.x && x <= L.x + w && y >= L.y && y <= L.y + h) {
        S.drag = { L, dx: x - L.x, dy: y - L.y };
        view.setPointerCapture(e.pointerId);
        return;
      }
    }
  });
  view.addEventListener("pointermove", (e) => {
    if (!S.drag) return;
    const r = view.getBoundingClientRect();
    const sx = S.raster.width / r.width;
    S.drag.L.x = (e.clientX - r.left) * sx - S.drag.dx;
    S.drag.L.y = (e.clientY - r.top) * sx - S.drag.dy;
    render();
  });
  view.addEventListener("pointerup", () => { S.drag = null; });

  log("kernel online // Workers AI", "sys");
  post("health").catch(() => log("backend unreachable", "err"));
})();
