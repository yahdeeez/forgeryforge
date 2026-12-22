(() => {
  "use strict";

  const DEFAULT_FILTERS = Object.freeze({
    contrast: 100,
    brightness: 100,
    blur: 0,
    grayscale: 0,
    sepia: 0,
    rotate: 0,
  });

  const ISP_PRESETS = Object.freeze({
    enhance: { contrast: 130, brightness: 108, blur: 0, grayscale: 0, sepia: 0 },
    bw: { grayscale: 100, contrast: 120 },
    grayscale: { grayscale: 100 },
    sepia: { sepia: 85, contrast: 108, brightness: 102 },
    bright: { brightness: 130 },
    dark: { brightness: 75 },
    blur: { blur: 4 },
    rotate90: { rotate: 90 },
    rotate180: { rotate: 180 },
    "rotate-90": { rotate: -90 },
    reset: { ...DEFAULT_FILTERS },
  });

  const FONT_STACK =
    'ui-monospace, "JetBrains Mono", "IBM Plex Mono", Menlo, Consolas, monospace';

  const state = {
    baseImage: null,
    imageName: "",
    filters: { ...DEFAULT_FILTERS },
    layers: [],
    selectedLayerId: null,
    nextLayerId: 1,
    dragging: null,
    busy: false,
    history: [],
    historyIndex: -1,
    logs: [],
  };

  const el = {
    healthBadge: document.getElementById("healthBadge"),
    healthText: document.getElementById("healthText"),
    canvasMeta: document.getElementById("canvasMeta"),
    helpBtn: document.getElementById("helpBtn"),
    closeHelpBtn: document.getElementById("closeHelpBtn"),
    helpOverlay: document.getElementById("helpOverlay"),

    dropZone: document.getElementById("dropZone"),
    fileInput: document.getElementById("fileInput"),
    dropStatus: document.getElementById("dropStatus"),
    sampleBtn: document.getElementById("sampleBtn"),
    clearImgBtn: document.getElementById("clearImgBtn"),

    promptInput: document.getElementById("promptInput"),
    strengthSlider: document.getElementById("strengthSlider"),
    strengthVal: document.getElementById("strengthVal"),
    editBtn: document.getElementById("editBtn"),
    fabricateBtn: document.getElementById("fabricateBtn"),
    docTypeInput: document.getElementById("docTypeInput"),
    auditBtn: document.getElementById("auditBtn"),

    resetIspBtn: document.getElementById("resetIspBtn"),
    contrastSlider: document.getElementById("contrastSlider"),
    contrastVal: document.getElementById("contrastVal"),
    brightnessSlider: document.getElementById("brightnessSlider"),
    brightnessVal: document.getElementById("brightnessVal"),
    blurSlider: document.getElementById("blurSlider"),
    blurVal: document.getElementById("blurVal"),
    grayscaleSlider: document.getElementById("grayscaleSlider"),
    grayscaleVal: document.getElementById("grayscaleVal"),
    sepiaSlider: document.getElementById("sepiaSlider"),
    sepiaVal: document.getElementById("sepiaVal"),
    rotateSlider: document.getElementById("rotateSlider"),
    rotateVal: document.getElementById("rotateVal"),

    textContentInput: document.getElementById("textContentInput"),
    textSizeSlider: document.getElementById("textSizeSlider"),
    textSizeVal: document.getElementById("textSizeVal"),
    textOpacitySlider: document.getElementById("textOpacitySlider"),
    textOpacityVal: document.getElementById("textOpacityVal"),
    textTiltSlider: document.getElementById("textTiltSlider"),
    textTiltVal: document.getElementById("textTiltVal"),
    textColorInput: document.getElementById("textColorInput"),
    textColorVal: document.getElementById("textColorVal"),
    addTextBtn: document.getElementById("addTextBtn"),
    deleteTextBtn: document.getElementById("deleteTextBtn"),
    layerCount: document.getElementById("layerCount"),
    layerList: document.getElementById("layerList"),

    exportPngBtn: document.getElementById("exportPngBtn"),
    printBtn: document.getElementById("printBtn"),
    printImage: document.getElementById("printImage"),

    stageViewport: document.getElementById("stageViewport"),
    canvas: document.getElementById("stageCanvas"),
    emptyState: document.getElementById("emptyState"),
    busyOverlay: document.getElementById("busyOverlay"),
    busyText: document.getElementById("busyText"),

    consoleOutput: document.getElementById("consoleOutput"),
    copyLogBtn: document.getElementById("copyLogBtn"),
    clearLogBtn: document.getElementById("clearLogBtn"),

    cmdForm: document.getElementById("cmdForm"),
    cmdInput: document.getElementById("cmdInput"),
    cmdRunBtn: document.getElementById("cmdRunBtn"),
  };

  const ctx = el.canvas.getContext("2d");

  function timestamp() {
    const now = new Date();
    return now.toTimeString().slice(0, 8);
  }

  function log(message, kind = "info") {
    const time = timestamp();
    state.logs.push({ time, message, kind });
    if (state.logs.length > 200) state.logs.shift();

    const row = document.createElement("div");
    row.className = `log-entry log-${kind}`;

    const ts = document.createElement("span");
    ts.className = "log-time";
    ts.textContent = time;

    const msg = document.createElement("span");
    msg.className = "log-msg";
    msg.textContent = message;

    row.appendChild(ts);
    row.appendChild(msg);
    el.consoleOutput.appendChild(row);
    el.consoleOutput.scrollTop = el.consoleOutput.scrollHeight;
  }

  function setBusy(isBusy, label = "PROCESSING...") {
    state.busy = isBusy;
    el.busyOverlay.hidden = !isBusy;
    el.busyText.textContent = label;
    el.editBtn.disabled = isBusy;
    el.fabricateBtn.disabled = isBusy;
    el.auditBtn.disabled = isBusy;
    el.cmdRunBtn.disabled = isBusy;
  }

  function clamp(value, min, max, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  function computeCanvasSize() {
    if (!state.baseImage) {
      return { width: 800, height: 540 };
    }
    const iw = state.baseImage.naturalWidth || state.baseImage.width;
    const ih = state.baseImage.naturalHeight || state.baseImage.height;
    const rad = (state.filters.rotate * Math.PI) / 180;
    const cos = Math.abs(Math.cos(rad));
    const sin = Math.abs(Math.sin(rad));
    const width = Math.max(1, Math.round(iw * cos + ih * sin));
    const height = Math.max(1, Math.round(iw * sin + ih * cos));
    return { width, height };
  }

  function buildFilterString() {
    const f = state.filters;
    return [
      `contrast(${f.contrast}%)`,
      `brightness(${f.brightness}%)`,
      `blur(${f.blur}px)`,
      `grayscale(${f.grayscale}%)`,
      `sepia(${f.sepia}%)`,
    ].join(" ");
  }

  function measureLayerBounds(targetCtx, layer) {
    targetCtx.save();
    targetCtx.font = `700 ${layer.size}px ${FONT_STACK}`;
    const metrics = targetCtx.measureText(layer.text || " ");
    const width = Math.max(20, metrics.width);
    const height = Math.max(16, layer.size * 1.15);
    targetCtx.restore();
    return { width, height };
  }

  function renderToContext(targetCtx, width, height, showSelection) {
    targetCtx.save();
    targetCtx.clearRect(0, 0, width, height);

    if (state.baseImage) {
      const iw = state.baseImage.naturalWidth || state.baseImage.width;
      const ih = state.baseImage.naturalHeight || state.baseImage.height;
      targetCtx.save();
      targetCtx.filter = buildFilterString();
      targetCtx.translate(width / 2, height / 2);
      targetCtx.rotate((state.filters.rotate * Math.PI) / 180);
      targetCtx.drawImage(state.baseImage, -iw / 2, -ih / 2, iw, ih);
      targetCtx.restore();
    } else if (showSelection) {
      targetCtx.fillStyle = "#060e08";
      targetCtx.fillRect(0, 0, width, height);
    }

    targetCtx.filter = "none";
    for (const layer of state.layers) {
      targetCtx.save();
      targetCtx.translate(layer.x, layer.y);
      targetCtx.rotate((layer.tilt * Math.PI) / 180);
      targetCtx.globalAlpha = clamp(layer.opacity, 0.05, 1, 1);
      targetCtx.font = `700 ${layer.size}px ${FONT_STACK}`;
      targetCtx.textAlign = "center";
      targetCtx.textBaseline = "middle";
      targetCtx.fillStyle = layer.color;
      targetCtx.fillText(layer.text, 0, 0);

      if (showSelection && layer.id === state.selectedLayerId) {
        const bounds = measureLayerBounds(targetCtx, layer);
        targetCtx.globalAlpha = 0.9;
        targetCtx.strokeStyle = "#6bff95";
        targetCtx.lineWidth = Math.max(1.5, Math.min(3, width / 420));
        targetCtx.setLineDash([6, 4]);
        targetCtx.strokeRect(
          -bounds.width / 2 - 8,
          -bounds.height / 2 - 6,
          bounds.width + 16,
          bounds.height + 12
        );
      }
      targetCtx.restore();
    }

    targetCtx.restore();
  }

  function render() {
    const { width, height } = computeCanvasSize();
    if (el.canvas.width !== width || el.canvas.height !== height) {
      el.canvas.width = width;
      el.canvas.height = height;
    }
    renderToContext(ctx, width, height, true);

    const hasContent = Boolean(state.baseImage || state.layers.length > 0);
    el.emptyState.hidden = hasContent;

    if (state.baseImage) {
      el.canvasMeta.textContent = `${width}×${height}` + (state.imageName ? ` · ${state.imageName}` : "");
    } else {
      el.canvasMeta.textContent = "NO IMAGE";
    }
  }

  function createBakedCanvas() {
    const { width, height } = computeCanvasSize();
    const offscreen = document.createElement("canvas");
    offscreen.width = width;
    offscreen.height = height;
    const octx = offscreen.getContext("2d");
    renderToContext(octx, width, height, false);
    return offscreen;
  }

  function loadImageFromUrl(src, label = "image") {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        state.baseImage = img;
        state.imageName = label;
        el.dropStatus.textContent = `${label} (${img.naturalWidth}×${img.naturalHeight})`;
        render();
        resolve(img);
      };
      img.onerror = () => reject(new Error("Failed to decode image data."));
      img.src = src;
    });
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error("Failed to read file."));
      reader.readAsDataURL(file);
    });
  }

  async function handleImageFile(file) {
    if (!file || !file.type.startsWith("image/")) {
      log("Only image files (PNG, JPG, WEBP) are accepted.", "warn");
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      await loadImageFromUrl(dataUrl, file.name);
      resetFilters();
      state.layers = [];
      state.selectedLayerId = null;
      syncLayerUI();
      render();
      log(`Loaded ${file.name} (${state.baseImage.naturalWidth}×${state.baseImage.naturalHeight}).`);
    } catch (err) {
      log(err.message, "err");
    }
  }

  function loadSampleCard() {
    const c = document.createElement("canvas");
    c.width = 768;
    c.height = 512;
    const s = c.getContext("2d");

    s.fillStyle = "#e8ece6";
    s.fillRect(0, 0, c.width, c.height);

    s.fillStyle = "#162619";
    s.fillRect(36, 36, c.width - 72, 64);

    s.fillStyle = "#6bff95";
    s.font = `700 22px ${FONT_STACK}`;
    s.fillText("INVOICE // DOC-2026-0419", 58, 76);

    s.strokeStyle = "#2b4230";
    s.lineWidth = 2;
    s.strokeRect(36, 36, c.width - 72, c.height - 72);

    s.fillStyle = "#1a241c";
    s.font = `600 15px ${FONT_STACK}`;
    s.fillText("ISSUER:   NORTHSTAR LOGISTICS LTD.", 58, 146);
    s.fillText("DATE:     2026-12-22", 58, 174);
    s.fillText("REF:      PO-8841-A", 58, 202);
    s.fillText("STATUS:   PENDING INSPECTION", 58, 230);

    s.strokeStyle = "#95a899";
    s.lineWidth = 1;
    s.beginPath();
    s.moveTo(58, 260);
    s.lineTo(c.width - 58, 260);
    s.moveTo(58, 300);
    s.lineTo(c.width - 58, 300);
    s.moveTo(58, 386);
    s.lineTo(c.width - 58, 386);
    s.stroke();

    s.font = `700 14px ${FONT_STACK}`;
    s.fillText("ITEM", 58, 286);
    s.fillText("QTY", 460, 286);
    s.fillText("AMOUNT", 590, 286);

    s.font = `400 14px ${FONT_STACK}`;
    s.fillText("OPTICAL SCANNER CALIBRATION", 58, 330);
    s.fillText("1", 468, 330);
    s.fillText("$420.00", 590, 330);
    s.fillText("ARCHIVE ENCODING SERVICE", 58, 362);
    s.fillText("2", 468, 362);
    s.fillText("$280.00", 590, 362);

    s.font = `700 18px ${FONT_STACK}`;
    s.fillText("TOTAL DUE: $700.00", 486, 428);

    s.fillStyle = "#5b7060";
    s.font = `400 12px ${FONT_STACK}`;
    s.fillText("SYNTHETIC TEST CARD GENERATED LOCALLY", 58, 452);

    loadImageFromUrl(c.toDataURL("image/png"), "sample-invoice.png").then(() => {
      resetFilters();
      state.layers = [];
      state.selectedLayerId = null;
      syncLayerUI();
      render();
      log("Loaded local sample invoice card (768×512).");
    });
  }

  function syncFilterUI() {
    el.contrastSlider.value = state.filters.contrast;
    el.contrastVal.textContent = `${state.filters.contrast}%`;
    el.brightnessSlider.value = state.filters.brightness;
    el.brightnessVal.textContent = `${state.filters.brightness}%`;
    el.blurSlider.value = state.filters.blur;
    el.blurVal.textContent = `${state.filters.blur}px`;
    el.grayscaleSlider.value = state.filters.grayscale;
    el.grayscaleVal.textContent = `${state.filters.grayscale}%`;
    el.sepiaSlider.value = state.filters.sepia;
    el.sepiaVal.textContent = `${state.filters.sepia}%`;
    el.rotateSlider.value = state.filters.rotate;
    el.rotateVal.textContent = `${state.filters.rotate}°`;
  }

  function resetFilters() {
    state.filters = { ...DEFAULT_FILTERS };
    syncFilterUI();
    render();
  }

  function getSelectedLayer() {
    return state.layers.find((l) => l.id === state.selectedLayerId) || null;
  }

  function syncLayerControlsFromSelection() {
    const layer = getSelectedLayer();
    el.deleteTextBtn.disabled = !layer;
    if (!layer) return;
    el.textContentInput.value = layer.text;
    el.textSizeSlider.value = layer.size;
    el.textSizeVal.textContent = `${layer.size}px`;
    el.textOpacitySlider.value = layer.opacity;
    el.textOpacityVal.textContent = Number(layer.opacity).toFixed(2);
    el.textTiltSlider.value = layer.tilt;
    el.textTiltVal.textContent = `${layer.tilt}°`;
    el.textColorInput.value = layer.color;
    el.textColorVal.textContent = layer.color.toUpperCase();
  }

  function syncLayerUI() {
    const count = state.layers.length;
    el.layerCount.textContent = `${count} ${count === 1 ? "LAYER" : "LAYERS"}`;
    el.layerList.textContent = "";

    for (const layer of state.layers) {
      const li = document.createElement("li");
      li.className = "layer-item" + (layer.id === state.selectedLayerId ? " active" : "");

      const textSpan = document.createElement("span");
      textSpan.className = "layer-item-text";
      textSpan.textContent = `#${layer.id} ${layer.text}`;

      const swatch = document.createElement("span");
      swatch.className = "layer-swatch";
      swatch.style.background = layer.color;

      li.appendChild(textSpan);
      li.appendChild(swatch);
      li.addEventListener("click", () => {
        state.selectedLayerId = layer.id;
        syncLayerUI();
        syncLayerControlsFromSelection();
        render();
      });
      el.layerList.appendChild(li);
    }

    syncLayerControlsFromSelection();
  }

  function addTextLayer(arg) {
    let text = el.textContentInput.value.trim() || "TEXT";
    let size = Number(el.textSizeSlider.value);
    let opacity = Number(el.textOpacitySlider.value);
    let tilt = Number(el.textTiltSlider.value);
    let color = el.textColorInput.value;

    if (typeof arg === "string" && arg.trim()) {
      text = arg.trim();
    } else if (arg && typeof arg === "object") {
      if (typeof arg.text === "string" && arg.text.trim()) text = arg.text.trim();
      if (arg.size !== undefined) size = clamp(arg.size, 12, 160, size);
      if (arg.opacity !== undefined) opacity = clamp(arg.opacity, 0.05, 1, opacity);
      if (arg.tilt !== undefined) tilt = clamp(arg.tilt, -180, 180, tilt);
      if (typeof arg.color === "string") color = arg.color;
    }

    const offset = (state.layers.length % 5) * 16;
    const layer = {
      id: state.nextLayerId++,
      text,
      size,
      opacity,
      tilt,
      color,
      x: el.canvas.width / 2 + offset,
      y: el.canvas.height / 2 + offset,
    };

    state.layers.push(layer);
    state.selectedLayerId = layer.id;
    syncLayerUI();
    render();
    log(`Added text layer #${layer.id}: "${layer.text}" (drag on canvas to position).`);
  }

  function deleteSelectedLayer() {
    if (state.selectedLayerId === null) return;
    const idx = state.layers.findIndex((l) => l.id === state.selectedLayerId);
    if (idx === -1) return;
    const [removed] = state.layers.splice(idx, 1);
    state.selectedLayerId = state.layers.length ? state.layers[state.layers.length - 1].id : null;
    syncLayerUI();
    render();
    log(`Deleted text layer #${removed.id}.`);
  }

  /**
   * Bake active ISP filter sliders and text layers into the canvas pixels,
   * reset all filters, clear baked text layers, and return the PNG data URL.
   */
  async function bakeAndReset() {
    const baked = createBakedCanvas();
    const dataUrl = baked.toDataURL("image/png");
    state.filters = { ...DEFAULT_FILTERS };
    state.layers = [];
    state.selectedLayerId = null;
    syncFilterUI();
    syncLayerUI();
    await loadImageFromUrl(dataUrl, state.imageName || "baked.png");
    return dataUrl;
  }

  function applyIspArg(arg) {
    if (typeof arg !== "string" || !arg.trim()) {
      resetFilters();
      log("ISP filters reset.");
      return;
    }

    const normalized = arg.trim().toLowerCase();
    if (ISP_PRESETS[normalized]) {
      if (normalized === "reset") {
        state.filters = { ...DEFAULT_FILTERS };
      } else {
        Object.assign(state.filters, ISP_PRESETS[normalized]);
      }
      syncFilterUI();
      render();
      log(`Applied ISP preset: ${normalized}.`);
      return;
    }

    let changed = false;
    const pairs = normalized.split(/[,;\s]+/);
    for (const pair of pairs) {
      const [rawKey, rawVal] = pair.split(/[=:]/);
      if (!rawKey || rawVal === undefined) continue;
      const key = rawKey.trim();
      const val = Number(rawVal);
      if (!Number.isFinite(val)) continue;
      switch (key) {
        case "contrast":
          state.filters.contrast = clamp(val, 50, 200, state.filters.contrast);
          changed = true;
          break;
        case "brightness":
          state.filters.brightness = clamp(val, 50, 200, state.filters.brightness);
          changed = true;
          break;
        case "blur":
          state.filters.blur = clamp(val, 0, 20, state.filters.blur);
          changed = true;
          break;
        case "grayscale":
          state.filters.grayscale = clamp(val, 0, 100, state.filters.grayscale);
          changed = true;
          break;
        case "sepia":
          state.filters.sepia = clamp(val, 0, 100, state.filters.sepia);
          changed = true;
          break;
        case "rotate":
          state.filters.rotate = clamp(val, -180, 180, state.filters.rotate);
          changed = true;
          break;
      }
    }

    if (changed) {
      syncFilterUI();
      render();
      log(`Updated ISP filters: ${arg}`);
    } else {
      log(`Unrecognized ISP setting "${arg}". Try enhance, bw, sepia, reset, or contrast=130.`, "warn");
    }
  }

  async function apiPost(path, payload) {
    const res = await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const text = await res.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      throw new Error(`HTTP ${res.status}: non-JSON response from ${path}`);
    }
    if (!res.ok) {
      throw new Error(data.error || `HTTP ${res.status} from ${path}`);
    }
    return data;
  }

  async function runEdit() {
    if (!state.baseImage) {
      log("No base image loaded. Drop an image, load SAMPLE, or run fabricate.", "warn");
      return;
    }
    const prompt = el.promptInput.value.trim();
    if (!prompt) {
      log("Enter a prompt before executing img2img edit.", "warn");
      el.promptInput.focus();
      return;
    }
    const strength = clamp(el.strengthSlider.value, 0.15, 0.9, 0.55);
    setBusy(true, "BAKING & RUNNING IMG2IMG...");
    try {
      const bakedDataUrl = await bakeAndReset();
      log(`POST /api/edit (strength=${strength.toFixed(2)})...`, "cmd");
      const data = await apiPost("/api/edit", {
        image: bakedDataUrl,
        prompt,
        strength,
      });
      if (!data.image) throw new Error("No image returned by /api/edit.");
      await loadImageFromUrl(data.image, "edited.png");
      log("Edit complete. Filters reset and output loaded onto stage.");
    } catch (err) {
      log(`Edit failed: ${err.message}`, "err");
    } finally {
      setBusy(false);
    }
  }

  async function runFabricate(overridePrompt) {
    const prompt =
      typeof overridePrompt === "string" && overridePrompt.trim()
        ? overridePrompt.trim()
        : el.promptInput.value.trim();

    if (!prompt) {
      log("Provide a prompt to fabricate an image.", "warn");
      el.promptInput.focus();
      return;
    }

    el.promptInput.value = prompt;
    setBusy(true, "FABRICATING IMAGE (TXT2IMG)...");
    try {
      log(`POST /api/fabricate "${prompt}"...`, "cmd");
      const data = await apiPost("/api/fabricate", { prompt });
      if (!data.image) throw new Error("No image returned by /api/fabricate.");
      state.filters = { ...DEFAULT_FILTERS };
      state.layers = [];
      state.selectedLayerId = null;
      syncFilterUI();
      syncLayerUI();
      await loadImageFromUrl(data.image, "fabricated.png");
      log("Fabrication complete. Output loaded onto stage.");
    } catch (err) {
      log(`Fabricate failed: ${err.message}`, "err");
    } finally {
      setBusy(false);
    }
  }

  async function runAudit(overrideDocType) {
    if (!state.baseImage) {
      log("No image on stage to audit.", "warn");
      return;
    }
    const docType =
      typeof overrideDocType === "string" && overrideDocType.trim()
        ? overrideDocType.trim()
        : el.docTypeInput.value.trim() || "general document";
    el.docTypeInput.value = docType;

    setBusy(true, `BAKING & AUDITING (${docType.toUpperCase()})...`);
    try {
      const bakedDataUrl = await bakeAndReset();
      log(`POST /api/audit (docType="${docType}")...`, "cmd");
      const data = await apiPost("/api/audit", {
        image: bakedDataUrl,
        docType,
      });
      const report = typeof data.report === "string" ? data.report : JSON.stringify(data, null, 2);
      log(report, "report");
    } catch (err) {
      log(`Audit failed: ${err.message}`, "err");
    } finally {
      setBusy(false);
    }
  }

  function exportPng() {
    if (!state.baseImage && state.layers.length === 0) {
      log("Nothing to export.", "warn");
      return;
    }
    const baked = createBakedCanvas();
    const url = baked.toDataURL("image/png");
    const a = document.createElement("a");
    const stem = (state.imageName || "doclab").replace(/\.[^.]+$/, "");
    a.href = url;
    a.download = `${stem}-export.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    log(`Exported PNG: ${a.download} (${baked.width}×${baked.height}).`);
  }

  function printCanvas() {
    if (!state.baseImage && state.layers.length === 0) {
      log("Nothing to print.", "warn");
      return;
    }
    const baked = createBakedCanvas();
    el.printImage.src = baked.toDataURL("image/png");
    log("Opening print preview for baked canvas.");
    setTimeout(() => window.print(), 80);
  }

  function toggleHelp(force) {
    const show = typeof force === "boolean" ? force : el.helpOverlay.hidden;
    el.helpOverlay.hidden = !show;
  }

  const COMMANDS = {
    set_prompt(arg) {
      if (typeof arg === "string") {
        el.promptInput.value = arg;
        log(`Prompt set: "${arg}"`);
      }
    },
    set_strength(arg) {
      const value = clamp(arg, 0.15, 0.9, Number(el.strengthSlider.value));
      el.strengthSlider.value = value.toFixed(2);
      el.strengthVal.textContent = value.toFixed(2);
      log(`Strength set: ${value.toFixed(2)}`);
    },
    async execute() {
      await runEdit();
    },
    async audit(arg) {
      await runAudit(typeof arg === "string" ? arg : undefined);
    },
    export(arg) {
      const mode = typeof arg === "string" ? arg.trim().toLowerCase() : "png";
      if (mode === "print") {
        printCanvas();
      } else {
        exportPng();
      }
    },
    isp(arg) {
      applyIspArg(typeof arg === "string" ? arg : "reset");
    },
    add_text(arg) {
      addTextLayer(arg);
    },
    async fabricate(arg) {
      await runFabricate(typeof arg === "string" ? arg : undefined);
    },
    reset(arg) {
      resetFilters();
      if (typeof arg === "string" && arg.trim().toLowerCase() === "all") {
        state.layers = [];
        state.selectedLayerId = null;
        syncLayerUI();
        render();
        log("Reset ISP filters and cleared all text layers.");
      } else {
        log("Reset ISP filters to defaults.");
      }
    },
    help() {
      toggleHelp(true);
      log("Opened help reference (F1).");
    },
  };

  async function submitCommand(line) {
    const trimmed = line.trim();
    if (!trimmed) return;

    state.history.push(trimmed);
    state.historyIndex = state.history.length;
    el.cmdInput.value = "";
    log(`> ${trimmed}`, "cmd");

    setBusy(true, "PARSING COMMAND (/api/cmd)...");
    let commands;
    try {
      const data = await apiPost("/api/cmd", { line: trimmed });
      commands = Array.isArray(data.commands) ? data.commands : [{ cmd: "help" }];
    } catch (err) {
      log(`Command parser error: ${err.message}`, "err");
      setBusy(false);
      return;
    }
    setBusy(false);

    log(`Parsed: ${JSON.stringify(commands)}`);
    for (const entry of commands) {
      const fn = entry && COMMANDS[entry.cmd];
      if (!fn) {
        log(`Unknown command: ${entry?.cmd}`, "warn");
        continue;
      }
      await fn(entry.arg);
    }
  }

  function canvasPointFromEvent(event) {
    const rect = el.canvas.getBoundingClientRect();
    const scaleX = rect.width ? el.canvas.width / rect.width : 1;
    const scaleY = rect.height ? el.canvas.height / rect.height : 1;
    return {
      x: (event.clientX - rect.left) * scaleX,
      y: (event.clientY - rect.top) * scaleY,
    };
  }

  function hitTestLayer(px, py) {
    for (let i = state.layers.length - 1; i >= 0; i--) {
      const layer = state.layers[i];
      const dx = px - layer.x;
      const dy = py - layer.y;
      const rad = (-layer.tilt * Math.PI) / 180;
      const lx = dx * Math.cos(rad) - dy * Math.sin(rad);
      const ly = dx * Math.sin(rad) + dy * Math.cos(rad);
      const bounds = measureLayerBounds(ctx, layer);
      if (
        lx >= -bounds.width / 2 - 10 &&
        lx <= bounds.width / 2 + 10 &&
        ly >= -bounds.height / 2 - 8 &&
        ly <= bounds.height / 2 + 8
      ) {
        return layer;
      }
    }
    return null;
  }

  async function checkHealth() {
    try {
      const res = await fetch("/api/health", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data && data.ok === true) {
        el.healthBadge.className = "status-pill status-ok";
        el.healthText.textContent = "API: ONLINE";
        return;
      }
      throw new Error("unexpected payload");
    } catch {
      el.healthBadge.className = "status-pill status-err";
      el.healthText.textContent = "API: OFFLINE";
    }
  }

  function bindDropTarget(node) {
    node.addEventListener("dragover", (e) => {
      e.preventDefault();
      node.classList.add("dragover");
    });
    node.addEventListener("dragleave", (e) => {
      if (!node.contains(e.relatedTarget)) {
        node.classList.remove("dragover");
      }
    });
    node.addEventListener("drop", (e) => {
      e.preventDefault();
      node.classList.remove("dragover");
      const file = e.dataTransfer?.files?.[0];
      if (file) handleImageFile(file);
    });
  }

  function wireEvents() {
    // Drop zone & file input
    bindDropTarget(el.dropZone);
    bindDropTarget(el.stageViewport);
    el.dropZone.addEventListener("click", () => el.fileInput.click());
    el.dropZone.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        el.fileInput.click();
      }
    });
    el.fileInput.addEventListener("change", () => {
      const file = el.fileInput.files?.[0];
      if (file) handleImageFile(file);
      el.fileInput.value = "";
    });

    el.sampleBtn.addEventListener("click", loadSampleCard);
    el.clearImgBtn.addEventListener("click", () => {
      state.baseImage = null;
      state.imageName = "";
      state.layers = [];
      state.selectedLayerId = null;
      el.dropStatus.textContent = "PNG / JPG / WEBP";
      resetFilters();
      syncLayerUI();
      render();
      log("Cleared canvas buffer.");
    });

    // Strength slider & AI buttons
    el.strengthSlider.addEventListener("input", () => {
      el.strengthVal.textContent = Number(el.strengthSlider.value).toFixed(2);
    });
    el.editBtn.addEventListener("click", runEdit);
    el.fabricateBtn.addEventListener("click", () => runFabricate());
    el.auditBtn.addEventListener("click", () => runAudit());

    // ISP filter sliders
    const filterBindings = [
      ["contrast", el.contrastSlider, el.contrastVal, (v) => `${v}%`],
      ["brightness", el.brightnessSlider, el.brightnessVal, (v) => `${v}%`],
      ["blur", el.blurSlider, el.blurVal, (v) => `${v}px`],
      ["grayscale", el.grayscaleSlider, el.grayscaleVal, (v) => `${v}%`],
      ["sepia", el.sepiaSlider, el.sepiaVal, (v) => `${v}%`],
      ["rotate", el.rotateSlider, el.rotateVal, (v) => `${v}°`],
    ];
    for (const [key, slider, output, fmt] of filterBindings) {
      slider.addEventListener("input", () => {
        const val = Number(slider.value);
        state.filters[key] = val;
        output.textContent = fmt(val);
        render();
      });
    }
    el.resetIspBtn.addEventListener("click", () => {
      resetFilters();
      log("Reset ISP filters.");
    });

    // Text layer controls
    el.textContentInput.addEventListener("input", () => {
      const layer = getSelectedLayer();
      if (!layer) return;
      layer.text = el.textContentInput.value;
      syncLayerUI();
      render();
    });
    el.textSizeSlider.addEventListener("input", () => {
      const v = Number(el.textSizeSlider.value);
      el.textSizeVal.textContent = `${v}px`;
      const layer = getSelectedLayer();
      if (layer) {
        layer.size = v;
        render();
      }
    });
    el.textOpacitySlider.addEventListener("input", () => {
      const v = Number(el.textOpacitySlider.value);
      el.textOpacityVal.textContent = v.toFixed(2);
      const layer = getSelectedLayer();
      if (layer) {
        layer.opacity = v;
        render();
      }
    });
    el.textTiltSlider.addEventListener("input", () => {
      const v = Number(el.textTiltSlider.value);
      el.textTiltVal.textContent = `${v}°`;
      const layer = getSelectedLayer();
      if (layer) {
        layer.tilt = v;
        render();
      }
    });
    el.textColorInput.addEventListener("input", () => {
      const v = el.textColorInput.value;
      el.textColorVal.textContent = v.toUpperCase();
      const layer = getSelectedLayer();
      if (layer) {
        layer.color = v;
        syncLayerUI();
        render();
      }
    });
    el.addTextBtn.addEventListener("click", () => addTextLayer());
    el.deleteTextBtn.addEventListener("click", deleteSelectedLayer);

    // Export
    el.exportPngBtn.addEventListener("click", exportPng);
    el.printBtn.addEventListener("click", printCanvas);

    // Canvas pointer drag for text layers
    el.canvas.addEventListener("pointerdown", (e) => {
      if (state.busy) return;
      const pt = canvasPointFromEvent(e);
      const hit = hitTestLayer(pt.x, pt.y);
      if (hit) {
        state.selectedLayerId = hit.id;
        state.dragging = {
          layerId: hit.id,
          offsetX: pt.x - hit.x,
          offsetY: pt.y - hit.y,
        };
        el.canvas.setPointerCapture(e.pointerId);
        el.canvas.style.cursor = "grabbing";
        syncLayerUI();
        render();
      } else if (state.selectedLayerId !== null) {
        state.selectedLayerId = null;
        syncLayerUI();
        render();
      }
    });

    el.canvas.addEventListener("pointermove", (e) => {
      const pt = canvasPointFromEvent(e);
      if (state.dragging) {
        const layer = state.layers.find((l) => l.id === state.dragging.layerId);
        if (layer) {
          layer.x = pt.x - state.dragging.offsetX;
          layer.y = pt.y - state.dragging.offsetY;
          render();
        }
        return;
      }
      el.canvas.style.cursor = hitTestLayer(pt.x, pt.y) ? "grab" : "default";
    });

    const endDrag = (e) => {
      if (!state.dragging) return;
      state.dragging = null;
      el.canvas.style.cursor = "default";
      try {
        el.canvas.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if capture was already released.
      }
    };
    el.canvas.addEventListener("pointerup", endDrag);
    el.canvas.addEventListener("pointercancel", endDrag);

    // Console actions
    el.clearLogBtn.addEventListener("click", () => {
      state.logs = [];
      el.consoleOutput.textContent = "";
    });
    el.copyLogBtn.addEventListener("click", async () => {
      const text = state.logs.map((l) => `[${l.time}] ${l.message}`).join("\n");
      try {
        await navigator.clipboard.writeText(text);
        log("Copied terminal log to clipboard.");
      } catch {
        log("Clipboard access denied by browser.", "warn");
      }
    });

    // Command bar
    el.cmdForm.addEventListener("submit", (e) => {
      e.preventDefault();
      if (!state.busy) submitCommand(el.cmdInput.value);
    });
    el.cmdInput.addEventListener("keydown", (e) => {
      if (e.key === "ArrowUp") {
        if (state.history.length === 0) return;
        e.preventDefault();
        state.historyIndex = Math.max(0, state.historyIndex - 1);
        el.cmdInput.value = state.history[state.historyIndex] || "";
      } else if (e.key === "ArrowDown") {
        if (state.history.length === 0) return;
        e.preventDefault();
        state.historyIndex = Math.min(state.history.length, state.historyIndex + 1);
        el.cmdInput.value = state.history[state.historyIndex] || "";
      }
    });

    // Help overlay
    el.helpBtn.addEventListener("click", () => toggleHelp());
    el.closeHelpBtn.addEventListener("click", () => toggleHelp(false));
    el.helpOverlay.addEventListener("click", (e) => {
      if (e.target === el.helpOverlay) toggleHelp(false);
    });

    // Global keys
    window.addEventListener("keydown", (e) => {
      if (e.key === "F1") {
        e.preventDefault();
        toggleHelp();
        return;
      }
      if (e.key === "Escape") {
        if (!el.helpOverlay.hidden) {
          toggleHelp(false);
        } else if (state.selectedLayerId !== null) {
          state.selectedLayerId = null;
          syncLayerUI();
          render();
        }
        return;
      }
      const tag = document.activeElement?.tagName;
      const isTyping = tag === "INPUT" || tag === "TEXTAREA";
      if (!isTyping && (e.key === "Delete" || e.key === "Backspace")) {
        if (state.selectedLayerId !== null) {
          e.preventDefault();
          deleteSelectedLayer();
        }
      }
    });
  }

  function init() {
    syncFilterUI();
    syncLayerUI();
    render();
    wireEvents();
    checkHealth();
    log("DOCLAB terminal ready. Drop an image, click SAMPLE, or press F1 for help.");
  }

  init();
})();
