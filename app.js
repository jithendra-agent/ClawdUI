import Anthropic from "@anthropic-ai/sdk";
import express from "express";

const app = express();
app.use(express.json());

const API_KEY = process.env.ANTHROPIC_API_KEY || process.argv[2];
if (!API_KEY) {
  console.error("\n  Usage:  ANTHROPIC_API_KEY=sk-ant-... node app.js");
  console.error("  Optional: OPENAI_API_KEY=sk-... GEMINI_API_KEY=...\n");
  process.exit(1);
}
const OPENAI_KEY = process.env.OPENAI_API_KEY || "";
const GEMINI_KEY = process.env.GEMINI_API_KEY || "";
const INCEPTION_KEY = process.env.INCEPTION_API_KEY || "";
const client = new Anthropic({ apiKey: API_KEY });

// ═══════════════════════════════════════════════════════════════════
//  JSON EXTRACTION + REPAIR
// ═══════════════════════════════════════════════════════════════════

function repairJSON(text) {
  let s = text;
  s = s.replace(/,\s*([\]}])/g, "$1");
  s = s.replace(/\/\/[^\n]*/g, "");
  s = s.replace(/\/\*[\s\S]*?\*\//g, "");
  let ob = (s.match(/\{/g) || []).length, cb = (s.match(/\}/g) || []).length;
  while (cb < ob) { s += "}"; cb++; }
  let oa = (s.match(/\[/g) || []).length, ca = (s.match(/\]/g) || []).length;
  while (ca < oa) { s += "]"; ca++; }
  return s;
}

function extractJSON(text) {
  try { return JSON.parse(text.trim()); } catch {}
  const stripped = text.trim().replace(/^```(?:json)?\s*\n?/i, "").replace(/\n?\s*```\s*$/i, "").trim();
  try { return JSON.parse(stripped); } catch {}
  try { return JSON.parse(repairJSON(stripped)); } catch {}
  const f1 = text.indexOf("{"), l1 = text.lastIndexOf("}");
  if (f1 !== -1 && l1 > f1) {
    const s = text.slice(f1, l1 + 1);
    try { return JSON.parse(s); } catch {}
    try { return JSON.parse(repairJSON(s)); } catch {}
  }
  const f2 = text.indexOf("["), l2 = text.lastIndexOf("]");
  if (f2 !== -1 && l2 > f2) {
    const s = text.slice(f2, l2 + 1);
    try { return JSON.parse(s); } catch {}
    try { return JSON.parse(repairJSON(s)); } catch {}
  }
  return null;
}

function parseSections(text) {
  const clean = text.trim().replace(/^```(?:\w+)?\s*\n?/, "").replace(/\n?\s*```\s*$/, "").trim();
  const cssM = clean.match(/===\s*CSS\s*===([\s\S]*?)===\s*HTML\s*===/i);
  const htmlM = clean.match(/===\s*HTML\s*===([\s\S]*?)===\s*JS\s*===/i);
  const jsM = clean.match(/===\s*JS\s*===([\s\S]*?)(?:===\s*END\s*===|$)/i);
  if (cssM && htmlM && jsM) {
    return { css: cssM[1].trim(), html: htmlM[1].trim(), js: jsM[1].trim(), method: "sections" };
  }
  const styleM = clean.match(/<style[^>]*>([\s\S]*?)<\/style>/i);
  const scriptM = clean.match(/<script[^>]*>([\s\S]*?)<\/script>/gi);
  const bodyM = clean.match(/<body[^>]*>([\s\S]*)<\/body>/i);
  if (bodyM) {
    let body = bodyM[1].replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "").trim();
    const allJs = (scriptM || []).map(s => s.replace(/<\/?script[^>]*>/gi, "").trim()).join("\n\n");
    return { css: styleM ? styleM[1].trim() : "", html: body, js: allJs, method: "html-extract" };
  }
  return { css: "", html: clean, js: "", method: "raw-fallback" };
}

function normalizeData(pkg) {
  if (!pkg) return pkg;
  if (pkg.data && Array.isArray(pkg.data) && pkg.data.length > 0 && typeof pkg.data[0] === "object") return pkg;
  if (pkg.cols && pkg.rows) {
    pkg.data = pkg.rows.map(row => {
      const obj = {};
      pkg.cols.forEach((col, i) => { obj[col] = row[i] ?? null; });
      return obj;
    });
    return pkg;
  }
  return pkg;
}

// ═══════════════════════════════════════════════════════════════════
//  PROMPTS
// ═══════════════════════════════════════════════════════════════════

const SINGLE_PASS_PROMPT = `You generate self-contained HTML apps. Return ONLY valid HTML — no markdown, no backticks, no explanation.
RULES:
- Complete HTML document with inline <style> and <script>
- Modern CSS: flexbox/grid, variables, gradients, shadows, transitions
- Dark theme, vibrant accents, system fonts (-apple-system, sans-serif)
- No external resources. Interactive. Fill viewport (min-height:100vh)
- RICH DATA: 20+ items, realistic content. Add contextual FILTERS and SORT options.`;

const DATA_PROMPT = `You are a domain expert and data architect. Generate a compact JSON data package.

RESPOND WITH ONLY THE JSON OBJECT. No markdown. No backticks. No explanation. Start with { end with }.

COMPACT FORMAT — column names defined ONCE, rows are value arrays:
{
  "title": "App Title",
  "description": "One sentence",
  "layout": "layout description (e.g. 'header + filter bar + card grid')",
  "theme": { "accent": "#hex", "accent2": "#hex" },
  "filters": [
    { "field": "col_name", "label": "Label", "type": "select|toggle|range|search", "options": ["opt1","opt2"] }
  ],
  "sortFields": [
    { "field": "col_name", "label": "Label", "default": true }
  ],
  "cols": ["name", "type", "rating", "price"],
  "rows": [
    ["Basil", "herb", 4.5, 3.99],
    ["Tomato", "fruit", 4.8, 2.49]
  ]
}

CRITICAL:
- cols: array of field names (defined ONCE)
- rows: array of arrays, each row has values in same order as cols
- 20-30 rows minimum. Realistic, useful data.
- Meaningful filter options (3-8 per select). Include "search" type for text fields.
- Every filter/sort "field" must match a name in cols.
- Do NOT include a "data" key. Only use "cols" and "rows".
- NO markdown fences. NO text outside the JSON. Start with { end with }`;

// KEY INSIGHT: APP_DATA is injected by the template. Models only write logic, not data.
const TEMPLATE_BUILD_PROMPT = `Build a web app UI. Be concise. window.APP_DATA is ALREADY defined as a JS array before your code runs — do NOT redefine it.

Output using delimiters:
===CSS===
(CSS only, no <style> tags)
===HTML===
(body innerHTML only)
===JS===
(JS only, no <script> tags)
===END===

Template provides: CSS reset, :root vars (--bg --surface --surface2 --accent --accent2 --text --muted --border --radius:12px), body styled, window.APP_DATA already loaded.

Requirements: Use window.APP_DATA directly. Wire all filters (search/select/toggle). Sort with asc/desc. "Showing X of Y". Use CSS vars. Dark theme. Responsive. DOMContentLoaded. Keep code minimal.`;

const PAR_CSS_PROMPT = `CSS specialist. Generate ONLY raw CSS rules. No <style> tags. No markdown.
Page has: reset, :root vars (--bg,--surface,--accent,--accent2,--text,--muted,--border,--radius), body styled.
Style: header, search/filter controls, data cards/grid/table, hover effects, status counter, transitions, responsive.`;

const PAR_HTML_PROMPT = `HTML specialist. Generate ONLY inner HTML for <body>. No html/head/body/script/style tags. No markdown.
Build: header with title, filter controls (id="filter-{field}"), sort controls, status line, data container (id="data-container"). Semantic HTML, descriptive classes.`;

const PAR_JS_PROMPT = `JavaScript specialist. Generate ONLY raw JS. No <script> tags. No markdown.
window.APP_DATA is ALREADY defined as a JS array. Do NOT redefine it.
Implement: render, filters, sort, "Showing X of Y". DOMContentLoaded. querySelector with null checks.`;

// ═══════════════════════════════════════════════════════════════════
//  HTML TEMPLATE — data arrives via postMessage from parent
// ═══════════════════════════════════════════════════════════════════

function assembleHTML(title, theme, css, html, js, dataArray) {
  const accent = theme?.accent || "#6366f1";
  const accent2 = theme?.accent2 || "#7c3aed";
  const dataScript = dataArray ? `window.APP_DATA = ${JSON.stringify(dataArray)};` : "";
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0">
<title>${title || "App"}</title>
<style>
*,*::before,*::after{margin:0;padding:0;box-sizing:border-box}
:root{--bg:#0a0a0f;--surface:#141420;--surface2:#1a1a2e;--accent:${accent};--accent2:${accent2};--text:#e8e8f0;--muted:#888;--border:#1e1e2e;--radius:12px}
body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:var(--bg);color:var(--text);min-height:100vh;line-height:1.5;-webkit-font-smoothing:antialiased}
button{cursor:pointer;font-family:inherit}input,textarea,select{font-family:inherit}
${css}
</style></head><body>
${html}
<script>
${dataScript}
${js}
</script></body></html>`;
}

// Build context for model: schema + sample, NOT full data
function buildContext(dataPkg) {
  return JSON.stringify({
    title: dataPkg.title,
    description: dataPkg.description,
    layout: dataPkg.layout,
    theme: dataPkg.theme,
    filters: dataPkg.filters,
    sortFields: dataPkg.sortFields,
    totalRecords: dataPkg.data?.length || 0,
    sampleRecords: (dataPkg.data || []).slice(0, 3),
    allFields: dataPkg.data?.[0] ? Object.keys(dataPkg.data[0]) : dataPkg.cols || [],
  }, null, 2);
}

// ═══════════════════════════════════════════════════════════════════
//  MODEL CALL HELPERS
// ═══════════════════════════════════════════════════════════════════

async function callHaiku(system, userContent, maxTokens = 8192) {
  const t0 = Date.now();
  let text = "", firstToken = 0;
  const stream = client.messages.stream({
    model: "claude-haiku-4-5", max_tokens: maxTokens, system,
    messages: [{ role: "user", content: userContent }],
  });
  for await (const event of stream) {
    if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
      if (!firstToken) firstToken = Date.now();
      text += event.delta.text;
    }
  }
  const final = await stream.finalMessage();
  const totalMs = Date.now() - t0;
  return { text, timing: { ttft: firstToken ? firstToken - t0 : 0, generation: totalMs - (firstToken ? firstToken - t0 : 0), total: totalMs }, usage: final.usage };
}

async function callOpenAI(system, userContent, maxTokens = 8192, model = "gpt-5-mini") {
  if (!OPENAI_KEY) throw new Error("OPENAI_API_KEY not set — pass it as env var");
  const t0 = Date.now();
  const resp = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${OPENAI_KEY}` },
    body: JSON.stringify({ model, max_completion_tokens: maxTokens, messages: [{ role: "system", content: system }, { role: "user", content: userContent }] }),
  });
  const json = await resp.json();
  if (json.error) throw new Error(`OpenAI: ${json.error.message}`);
  const totalMs = Date.now() - t0;
  return { text: json.choices[0].message.content, timing: { ttft: 0, generation: totalMs, total: totalMs }, usage: { input_tokens: json.usage?.prompt_tokens || 0, output_tokens: json.usage?.completion_tokens || 0 } };
}

// Streaming OpenAI — SSE with onDelta callback for mid-stream schema detection
async function streamOpenAI(system, userContent, maxTokens = 8192, model = "gpt-5-mini", onDelta) {
  if (!OPENAI_KEY) throw new Error("OPENAI_API_KEY not set — pass it as env var");
  const t0 = Date.now();
  let text = "", firstToken = 0, inputTokens = 0, outputTokens = 0;
  const resp = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${OPENAI_KEY}` },
    body: JSON.stringify({ model, max_completion_tokens: maxTokens, stream: true, messages: [{ role: "system", content: system }, { role: "user", content: userContent }] }),
  });
  if (!resp.ok) { const err = await resp.json(); throw new Error(`OpenAI: ${err.error?.message || resp.statusText}`); }
  const reader = resp.body;
  const dec = new TextDecoder();
  let buf = "";
  for await (const chunk of reader) {
    buf += dec.decode(chunk, { stream: true });
    const lines = buf.split("\n"); buf = lines.pop() || "";
    for (const ln of lines) {
      if (!ln.startsWith("data: ")) continue;
      const payload = ln.slice(6).trim();
      if (payload === "[DONE]") continue;
      try {
        const d = JSON.parse(payload);
        const delta = d.choices?.[0]?.delta?.content;
        if (delta) {
          if (!firstToken) firstToken = Date.now();
          text += delta;
          if (onDelta) onDelta(text);
        }
        if (d.usage) { inputTokens = d.usage.prompt_tokens || 0; outputTokens = d.usage.completion_tokens || 0; }
      } catch {}
    }
  }
  const totalMs = Date.now() - t0;
  return { text, timing: { ttft: firstToken ? firstToken - t0 : 0, generation: totalMs - (firstToken ? firstToken - t0 : 0), total: totalMs }, usage: { input_tokens: inputTokens, output_tokens: outputTokens } };
}

async function callGemini(system, userContent, maxTokens = 8192, model = "gemini-3-flash-preview") {
  if (!GEMINI_KEY) throw new Error("GEMINI_API_KEY not set — pass it as env var");
  const t0 = Date.now();
  const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${GEMINI_KEY}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ parts: [{ text: userContent }] }], generationConfig: { maxOutputTokens: maxTokens } }),
  });
  const json = await resp.json();
  if (json.error) throw new Error(`Gemini: ${json.error.message}`);
  const totalMs = Date.now() - t0;
  const u = json.usageMetadata || {};
  return { text: json.candidates?.[0]?.content?.parts?.[0]?.text || "", timing: { ttft: 0, generation: totalMs, total: totalMs }, usage: { input_tokens: u.promptTokenCount || 0, output_tokens: u.candidatesTokenCount || 0 } };
}

// Streaming Gemini — SSE via streamGenerateContent?alt=sse
async function streamGemini(system, userContent, maxTokens = 8192, model = "gemini-3-flash-preview", onDelta) {
  if (!GEMINI_KEY) throw new Error("GEMINI_API_KEY not set — pass it as env var");
  const t0 = Date.now();
  let text = "", firstToken = 0, inputTokens = 0, outputTokens = 0;
  const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse&key=${GEMINI_KEY}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ parts: [{ text: userContent }] }], generationConfig: { maxOutputTokens: maxTokens } }),
  });
  if (!resp.ok) { const err = await resp.json().catch(() => ({})); throw new Error(`Gemini: ${err.error?.message || resp.statusText}`); }
  const reader = resp.body;
  const dec = new TextDecoder();
  let buf = "";
  for await (const chunk of reader) {
    buf += dec.decode(chunk, { stream: true });
    const lines = buf.split("\n"); buf = lines.pop() || "";
    for (const ln of lines) {
      if (!ln.startsWith("data: ")) continue;
      try {
        const d = JSON.parse(ln.slice(6));
        const part = d.candidates?.[0]?.content?.parts?.[0]?.text;
        if (part) {
          if (!firstToken) firstToken = Date.now();
          text += part;
          if (onDelta) onDelta(text);
        }
        if (d.usageMetadata) { inputTokens = d.usageMetadata.promptTokenCount || 0; outputTokens = d.usageMetadata.candidatesTokenCount || 0; }
      } catch {}
    }
  }
  const totalMs = Date.now() - t0;
  return { text, timing: { ttft: firstToken ? firstToken - t0 : 0, generation: totalMs - (firstToken ? firstToken - t0 : 0), total: totalMs }, usage: { input_tokens: inputTokens, output_tokens: outputTokens } };
}

async function callMercury(system, userContent, maxTokens = 8192) {
  if (!INCEPTION_KEY) throw new Error("INCEPTION_API_KEY not set — pass it as env var");
  const t0 = Date.now();
  const resp = await fetch("https://api.inceptionlabs.ai/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${INCEPTION_KEY}` },
    body: JSON.stringify({ model: "mercury-2", max_tokens: maxTokens, messages: [{ role: "system", content: system }, { role: "user", content: userContent }] }),
  });
  const json = await resp.json();
  if (json.error) throw new Error(`Mercury: ${json.error.message || JSON.stringify(json.error)}`);
  const totalMs = Date.now() - t0;
  return { text: json.choices[0].message.content, timing: { ttft: 0, generation: totalMs, total: totalMs }, usage: { input_tokens: json.usage?.prompt_tokens || 0, output_tokens: json.usage?.completion_tokens || 0 } };
}

// Streaming Mercury — OpenAI-compatible SSE
async function streamMercury(system, userContent, maxTokens = 8192, onDelta) {
  if (!INCEPTION_KEY) throw new Error("INCEPTION_API_KEY not set — pass it as env var");
  const t0 = Date.now();
  let text = "", firstToken = 0, inputTokens = 0, outputTokens = 0;
  const resp = await fetch("https://api.inceptionlabs.ai/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${INCEPTION_KEY}` },
    body: JSON.stringify({ model: "mercury-2", max_tokens: maxTokens, stream: true, messages: [{ role: "system", content: system }, { role: "user", content: userContent }] }),
  });
  if (!resp.ok) { const err = await resp.json().catch(() => ({})); throw new Error(`Mercury: ${err.error?.message || resp.statusText}`); }
  const reader = resp.body;
  const dec = new TextDecoder();
  let buf = "";
  for await (const chunk of reader) {
    buf += dec.decode(chunk, { stream: true });
    const lines = buf.split("\n"); buf = lines.pop() || "";
    for (const ln of lines) {
      if (!ln.startsWith("data: ")) continue;
      const payload = ln.slice(6).trim();
      if (payload === "[DONE]") continue;
      try {
        const d = JSON.parse(payload);
        const delta = d.choices?.[0]?.delta?.content;
        if (delta) {
          if (!firstToken) firstToken = Date.now();
          text += delta;
          if (onDelta) onDelta(text);
        }
        if (d.usage) { inputTokens = d.usage.prompt_tokens || 0; outputTokens = d.usage.completion_tokens || 0; }
      } catch {}
    }
  }
  const totalMs = Date.now() - t0;
  return { text, timing: { ttft: firstToken ? firstToken - t0 : 0, generation: totalMs - (firstToken ? firstToken - t0 : 0), total: totalMs }, usage: { input_tokens: inputTokens, output_tokens: outputTokens } };
}

function sse(res, data) { res.write(`data: ${JSON.stringify(data)}\n\n`); }
function sseHeaders(res) { res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" }); }

function buildFromOutput(text, dataPkg) {
  const sections = parseSections(text);
  return {
    html: assembleHTML(dataPkg.title, dataPkg.theme, sections.css, sections.html, sections.js, dataPkg.data),
    method: sections.method,
  };
}

// ═══════════════════════════════════════════════════════════════════
//  MODE 1: Single-Pass
// ═══════════════════════════════════════════════════════════════════

app.post("/api/generate/single", async (req, res) => {
  const { prompt, history = [] } = req.body;
  if (!prompt) return res.status(400).json({ error: "Prompt required" });
  sseHeaders(res);
  try {
    const t0 = Date.now();
    const messages = [...history, { role: "user", content: prompt }];
    const stream = client.messages.stream({ model: "claude-haiku-4-5", max_tokens: 8192, system: SINGLE_PASS_PROMPT, messages });
    let firstToken = 0;
    for await (const event of stream) {
      if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
        if (!firstToken) firstToken = Date.now();
        sse(res, { t: "d", text: event.delta.text });
      }
    }
    const final = await stream.finalMessage();
    const totalMs = Date.now() - t0;
    sse(res, { t: "done", timing: { mode: "Single-Pass (Haiku)", total: totalMs, stages: [{ name: "Full Build", ttft: firstToken ? firstToken - t0 : 0, generation: totalMs - (firstToken ? firstToken - t0 : 0), total: totalMs, tokens: final.usage.output_tokens }], totalTokens: { input: final.usage.input_tokens, output: final.usage.output_tokens } } });
  } catch (e) { sse(res, { t: "error", msg: e.message }); }
  res.end();
});

// ═══════════════════════════════════════════════════════════════════
//  MODE 2: Two-Pass Sequential
// ═══════════════════════════════════════════════════════════════════

app.post("/api/generate/two-pass", async (req, res) => {
  const { prompt } = req.body;
  if (!prompt) return res.status(400).json({ error: "Prompt required" });
  sseHeaders(res);
  const t0 = Date.now();
  try {
    sse(res, { t: "stage", name: "Generating data...", step: 1, of: 2 });
    const dataResult = await callHaiku(DATA_PROMPT, `Build this app: ${prompt}`, 8192);
    const rawPkg = extractJSON(dataResult.text);
    const dataPkg = normalizeData(rawPkg);
    sse(res, { t: "data-result", raw: dataResult.text, parsed: rawPkg, success: !!dataPkg, dataPkg: dataPkg ? { title: dataPkg.title, theme: dataPkg.theme, data: dataPkg.data } : null, timing: dataResult.timing, usage: dataResult.usage });
    if (!dataPkg) { sse(res, { t: "error", msg: "Data parse failed. Download raw output to inspect." }); res.end(); return; }

    sse(res, { t: "stage", name: "Building app (Haiku + template)...", step: 2, of: 2 });
    const ctx = buildContext(dataPkg);
    const buildInput = `App context (APP_DATA already injected with all ${dataPkg.data?.length || 0} records):\n${ctx}\n\nBuild the complete UI. Use APP_DATA directly.`;
    const buildResult = await callHaiku(TEMPLATE_BUILD_PROMPT, buildInput, 8192);
    const { html, method } = buildFromOutput(buildResult.text, dataPkg);
    const totalMs = Date.now() - t0;

    sse(res, { t: "d", text: html });
    sse(res, { t: "done", timing: { mode: "Two-Pass (template:" + method + ")", total: totalMs, stages: [
      { name: "1. Data Gen", ...dataResult.timing, tokens: dataResult.usage.output_tokens },
      { name: "2. Build", ...buildResult.timing, tokens: buildResult.usage.output_tokens }
    ], totalTokens: { input: dataResult.usage.input_tokens + buildResult.usage.input_tokens, output: dataResult.usage.output_tokens + buildResult.usage.output_tokens } } });
  } catch (e) { sse(res, { t: "error", msg: e.message }); }
  res.end();
});

// ═══════════════════════════════════════════════════════════════════
//  MODE 3: Data-Parallel
// ═══════════════════════════════════════════════════════════════════

app.post("/api/generate/data-parallel", async (req, res) => {
  const { prompt } = req.body;
  if (!prompt) return res.status(400).json({ error: "Prompt required" });
  sseHeaders(res);
  const t0 = Date.now();
  try {
    sse(res, { t: "stage", name: "Generating data...", step: 1, of: 3 });
    const dataResult = await callHaiku(DATA_PROMPT, `Build this app: ${prompt}`, 8192);
    const rawPkg = extractJSON(dataResult.text);
    const dataPkg = normalizeData(rawPkg);
    sse(res, { t: "data-result", raw: dataResult.text, parsed: rawPkg, success: !!dataPkg, dataPkg: dataPkg ? { title: dataPkg.title, theme: dataPkg.theme, data: dataPkg.data } : null, timing: dataResult.timing, usage: dataResult.usage });
    if (!dataPkg) { sse(res, { t: "error", msg: "Data parse failed." }); res.end(); return; }

    sse(res, { t: "stage", name: "Building CSS + HTML + JS in parallel...", step: 2, of: 3 });
    const ctx = buildContext(dataPkg);
    const workerInput = `App context (APP_DATA has ${dataPkg.data?.length || 0} records):\n${ctx}`;
    const t1 = Date.now();
    const [cssR, htmlR, jsR] = await Promise.all([
      callHaiku(PAR_CSS_PROMPT, workerInput, 4096),
      callHaiku(PAR_HTML_PROMPT, workerInput, 4096),
      callHaiku(PAR_JS_PROMPT, workerInput, 8192),
    ]);
    const parallelMs = Date.now() - t1;

    sse(res, { t: "stage", name: "Assembling...", step: 3, of: 3 });
    const pCSS = parseSections(cssR.text); const pHTML = parseSections(htmlR.text); const pJS = parseSections(jsR.text);
    const fullHtml = assembleHTML(dataPkg.title, dataPkg.theme, pCSS.css || cssR.text.trim(), pHTML.html || htmlR.text.trim(), pJS.js || jsR.text.trim(), dataPkg.data);
    const totalMs = Date.now() - t0;

    sse(res, { t: "d", text: fullHtml });
    const tIn = dataResult.usage.input_tokens + cssR.usage.input_tokens + htmlR.usage.input_tokens + jsR.usage.input_tokens;
    const tOut = dataResult.usage.output_tokens + cssR.usage.output_tokens + htmlR.usage.output_tokens + jsR.usage.output_tokens;
    sse(res, { t: "done", timing: { mode: "Data-Parallel (template)", total: totalMs, stages: [
      { name: "1. Data Gen", ...dataResult.timing, tokens: dataResult.usage.output_tokens },
      { name: "2a. CSS", ...cssR.timing, tokens: cssR.usage.output_tokens },
      { name: "2b. HTML", ...htmlR.timing, tokens: htmlR.usage.output_tokens },
      { name: "2c. JS", ...jsR.timing, tokens: jsR.usage.output_tokens },
    ], parallelWallTime: parallelMs, totalTokens: { input: tIn, output: tOut } } });
  } catch (e) { sse(res, { t: "error", msg: e.message }); }
  res.end();
});

// ═══════════════════════════════════════════════════════════════════
//  MODE 4: Multi-Model Race — streaming schema detection
// ═══════════════════════════════════════════════════════════════════

// All available models for the race
const ALL_MODELS = {
  haiku:        { name: "Haiku 4.5",      fn: (s, u) => callHaiku(s, u, 8192),     streamFn: null /* uses Anthropic SDK streaming below */ },
  "openai":     { name: "GPT-5-mini",     fn: (s, u) => callOpenAI(s, u, 8192),    streamFn: (s, u, cb) => streamOpenAI(s, u, 8192, "gpt-5-mini", cb) },
  "openai-nano":{ name: "GPT-5-nano",     fn: (s, u) => callOpenAI(s, u, 8192, "gpt-5-nano"), streamFn: (s, u, cb) => streamOpenAI(s, u, 8192, "gpt-5-nano", cb) },
  gemini:       { name: "Gemini 3 Flash",  fn: (s, u) => callGemini(s, u, 8192),   streamFn: (s, u, cb) => streamGemini(s, u, 8192, "gemini-3-flash-preview", cb) },
  "gemini-pro": { name: "Gemini 3.1 Pro", fn: (s, u) => callGemini(s, u, 8192, "gemini-3.1-pro-preview"), streamFn: (s, u, cb) => streamGemini(s, u, 8192, "gemini-3.1-pro-preview", cb) },
  mercury:      { name: "Mercury 2",      fn: (s, u) => callMercury(s, u, 8192),   streamFn: (s, u, cb) => streamMercury(s, u, 8192, cb) },
};

// Extract schema from partial JSON text (everything before "rows")
function extractSchema(text) {
  // Strip markdown fences before parsing
  let clean = text.replace(/^```(?:json)?\s*\n?/i, "").replace(/\n?\s*```\s*$/i, "");
  const idx = clean.indexOf('"rows"');
  if (idx === -1) return null;
  let partial = clean.slice(0, idx).replace(/,\s*$/, "");
  partial += "}";
  try { return JSON.parse(partial); } catch { return null; }
}

// Helper: fire builds for all race models
function fireBuildRace(res, modelIds, buildInput) {
  return modelIds.map((id) => {
    const m = ALL_MODELS[id];
    return m.fn(TEMPLATE_BUILD_PROMPT, buildInput)
      .then((r) => {
        const sections = parseSections(r.text);
        sse(res, { t: "model-done", id, name: m.name, css: sections.css, html: sections.html, js: sections.js, method: sections.method, timing: r.timing, usage: r.usage });
        return { id, name: m.name, timing: r.timing, usage: r.usage };
      })
      .catch((e) => {
        sse(res, { t: "model-error", id, name: m.name, error: e.message });
        return { id, name: m.name, error: e.message };
      });
  });
}

app.post("/api/generate/multi-model", async (req, res) => {
  const { prompt, models: selectedIds, dataModel: dataModelId } = req.body;
  if (!prompt) return res.status(400).json({ error: "Prompt required" });
  sseHeaders(res);
  const t0 = Date.now();

  // Filter to requested models (default all)
  const modelIds = (selectedIds && selectedIds.length) ? selectedIds.filter(id => ALL_MODELS[id]) : Object.keys(ALL_MODELS);
  const modelNames = modelIds.map(id => ALL_MODELS[id].name).join(" vs ");
  const dataModel = (dataModelId && ALL_MODELS[dataModelId]) ? dataModelId : "haiku";
  const dataModelName = ALL_MODELS[dataModel].name;

  try {
    sse(res, { t: "stage", name: `Generating schema + data with ${dataModelName}...`, step: 1, of: 2 });

    let text = "", buildPromises = null, dataTiming, dataUsage;
    const schemaTime = { start: Date.now() };
    let schemaEmitted = false;

    // Schema detection callback — shared by all streaming paths
    function onSchemaChunk(fullText) {
      if (schemaEmitted) return;
      const schema = extractSchema(fullText);
      if (schema) {
        schemaEmitted = true;
        schemaTime.end = Date.now();
        const schemaCtx = JSON.stringify({
          title: schema.title, description: schema.description,
          layout: schema.layout, theme: schema.theme,
          filters: schema.filters, sortFields: schema.sortFields,
          allFields: schema.cols || [],
          totalRecords: "20-30 (loading)",
        }, null, 2);
        const buildInput = `App context (APP_DATA will contain records with these fields):\n${schemaCtx}\n\nBuild the complete UI. Use window.APP_DATA directly.`;

        sse(res, { t: "schema-ready", schema, schemaMs: schemaTime.end - schemaTime.start });
        sse(res, { t: "stage", name: `Racing: ${modelNames}...`, step: 2, of: 2 });
        buildPromises = fireBuildRace(res, modelIds, buildInput);
      }
    }

    if (dataModel === "haiku") {
      // ── Streaming path: Haiku (Anthropic SDK) ──
      let firstToken = 0;
      const stream = client.messages.stream({
        model: "claude-haiku-4-5", max_tokens: 8192, system: DATA_PROMPT,
        messages: [{ role: "user", content: `Build this app: ${prompt}` }],
      });
      for await (const event of stream) {
        if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
          if (!firstToken) firstToken = Date.now();
          text += event.delta.text;
          onSchemaChunk(text);
        }
      }
      const final = await stream.finalMessage();
      const dataMs = Date.now() - t0;
      dataTiming = { ttft: firstToken ? firstToken - t0 : 0, generation: dataMs - (firstToken ? firstToken - t0 : 0), total: dataMs };
      dataUsage = final.usage;

    } else if (ALL_MODELS[dataModel]?.streamFn) {
      // ── Streaming path: OpenAI / Gemini / Mercury (SSE) ──
      const result = await ALL_MODELS[dataModel].streamFn(DATA_PROMPT, `Build this app: ${prompt}`, onSchemaChunk);
      text = result.text;
      dataTiming = result.timing;
      dataUsage = result.usage;

    } else {
      // ── Fallback: non-streaming ──
      const dataResult = await ALL_MODELS[dataModel].fn(DATA_PROMPT, `Build this app: ${prompt}`);
      text = dataResult.text;
      dataTiming = dataResult.timing;
      dataUsage = dataResult.usage;
      // Try schema extraction from full text
      onSchemaChunk(text);
    }

    // Parse full data
    const rawPkg = extractJSON(text);
    const dataPkg = normalizeData(rawPkg);
    sse(res, { t: "data-result", raw: text, parsed: rawPkg, success: !!dataPkg,
      dataPkg: dataPkg ? { title: dataPkg.title, theme: dataPkg.theme, data: dataPkg.data } : null,
      timing: dataTiming, usage: dataUsage });

    if (!dataPkg) { sse(res, { t: "error", msg: "Data parse failed. Download raw output to inspect." }); res.end(); return; }

    // If builds haven't started yet (non-streaming or schema not detected), start now with full data
    if (!buildPromises) {
      const ctx = buildContext(dataPkg);
      const buildInput = `App context (APP_DATA already injected with all ${dataPkg.data?.length || 0} records):\n${ctx}\n\nBuild the complete UI. Use window.APP_DATA directly.`;
      sse(res, { t: "stage", name: `Racing: ${modelNames}...`, step: 2, of: 2 });
      buildPromises = fireBuildRace(res, modelIds, buildInput);
    }

    // Wait for all builds to complete
    const raceResults = await Promise.all(buildPromises);
    const totalMs = Date.now() - t0;
    const schemaMsFinal = schemaTime.end ? schemaTime.end - schemaTime.start : null;
    sse(res, { t: "race-done", results: raceResults, dataTiming, schemaMs: schemaMsFinal, total: totalMs });
  } catch (e) { sse(res, { t: "error", msg: e.message }); }
  res.end();
});

// ═══════════════════════════════════════════════════════════════════
//  DEBUG
// ═══════════════════════════════════════════════════════════════════

app.post("/api/test-data", async (req, res) => {
  const { prompt } = req.body;
  if (!prompt) return res.status(400).json({ error: "Prompt required" });
  try {
    const result = await callHaiku(DATA_PROMPT, `Build this app: ${prompt}`, 8192);
    const rawParsed = extractJSON(result.text);
    const normalized = normalizeData(rawParsed);
    res.json({ raw: result.text, parsed: rawParsed, normalized, success: !!normalized, timing: result.timing, usage: result.usage, rawLength: result.text.length });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ═══════════════════════════════════════════════════════════════════
//  FRONTEND
// ═══════════════════════════════════════════════════════════════════

app.get("/", (req, res) => { res.setHeader("Content-Type", "text/html"); res.send(FRONTEND); });

const FRONTEND = /*html*/ `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Claude UI Studio</title>
<style>
  *,*::before,*::after{margin:0;padding:0;box-sizing:border-box}
  :root{--bg:#0a0a0f;--surface:#111118;--border:#1e1e2e;--text:#e0e0e0;--muted:#666;--accent:#6366f1;--accent2:#7c3aed;--radius:12px}
  body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:var(--bg);color:var(--text);height:100vh;display:flex;flex-direction:column;overflow:hidden}

  .hdr{display:flex;align-items:center;gap:10px;padding:11px 20px;border-bottom:1px solid var(--border);background:var(--surface);flex-wrap:wrap}
  .logo{width:30px;height:30px;border-radius:8px;background:linear-gradient(135deg,var(--accent),var(--accent2));display:flex;align-items:center;justify-content:center;font-weight:700;font-size:13px;color:#fff;flex-shrink:0}
  .hdr h1{font-size:16px;font-weight:700;background:linear-gradient(135deg,var(--accent),#a855f7);-webkit-background-clip:text;-webkit-text-fill-color:transparent}
  .modes{display:flex;gap:0;margin-left:12px;border-radius:8px;overflow:hidden;border:1px solid var(--border)}
  .mbtn{padding:5px 11px;background:transparent;border:none;color:var(--muted);font-size:11px;font-weight:600;cursor:pointer;transition:.2s;white-space:nowrap}
  .mbtn.on{background:var(--accent);color:#fff}
  .mbtn:hover:not(.on){color:var(--text);background:#1a1a2a}
  .hinfo{margin-left:auto;font-size:11px;color:var(--muted)}
  .model-bar{display:none;padding:6px 20px;background:#0d0d14;border-bottom:1px solid var(--border);align-items:center;gap:12px;flex-wrap:wrap}
  .model-bar.show{display:flex}
  .mb-label{font-size:11px;color:var(--muted);font-weight:600;white-space:nowrap}
  .mchk{display:flex;align-items:center;gap:5px;font-size:12px;color:var(--text);cursor:pointer;padding:3px 8px;border-radius:6px;border:1px solid var(--border);transition:.2s;user-select:none}
  .mchk:has(input:checked){border-color:var(--accent);background:rgba(99,102,241,.12)}
  .mchk input{accent-color:var(--accent);cursor:pointer;margin:0}
  .mchk-name{white-space:nowrap}

  .msgs{flex:1;overflow-y:auto;padding:16px}
  .msgs::-webkit-scrollbar{width:6px}
  .msgs::-webkit-scrollbar-thumb{background:var(--border);border-radius:3px}
  .m{margin-bottom:16px;animation:fi .3s}
  @keyframes fi{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
  .m.u{display:flex;justify-content:flex-end}
  .m.u .bbl{max-width:600px;padding:10px 16px;background:var(--accent);border-radius:16px 16px 4px 16px;color:#fff;font-size:14px;line-height:1.5;word-break:break-word}

  .dcard{border:1px solid var(--border);border-radius:var(--radius);overflow:hidden;background:#0d0d18;margin-bottom:10px}
  .dcard-hdr{padding:10px 14px;display:flex;align-items:center;gap:10px;flex-wrap:wrap;font-size:12px;border-bottom:1px solid var(--border)}
  .dcard-title{font-weight:700;color:var(--accent)}.dcard-stat{color:var(--muted)}
  .dcard-time{color:#a5b4fc;font-weight:600;font-variant-numeric:tabular-nums}
  .dcard-ok{color:#34d399;font-weight:600}.dcard-fail{color:#f87171;font-weight:600}
  .dl-btn{padding:3px 9px;background:#0f1a1a;border:1px solid #1a3a3a;border-radius:6px;color:#5eead4;font-size:11px;cursor:pointer;white-space:nowrap}
  .dl-btn:hover{background:#1a2a2a;color:#fff}
  .dcard-preview{max-height:150px;overflow-y:auto;padding:10px 14px;font-family:monospace;font-size:11px;line-height:1.4;color:#888;white-space:pre-wrap;word-break:break-all;background:#08080e}
  .dcard-preview::-webkit-scrollbar{width:4px}.dcard-preview::-webkit-scrollbar-thumb{background:#333;border-radius:2px}

  .pbox{border:1px solid var(--border);border-radius:var(--radius);overflow:hidden;background:var(--surface)}
  .tbar{display:flex;align-items:center;justify-content:space-between;padding:7px 12px;background:#161622;border-bottom:1px solid var(--border);font-size:12px;color:var(--muted);gap:8px;flex-wrap:wrap}
  .tbar .st{display:flex;align-items:center;gap:8px;flex:1;min-width:0}
  .tbar .acts{display:flex;gap:5px;flex-shrink:0}
  .tbar button{padding:3px 9px;background:var(--border);border:1px solid #2a2a3e;border-radius:6px;color:#aaa;font-size:11px;cursor:pointer}
  .tbar button:hover{color:#fff;border-color:var(--accent)}
  .tbar .timer{font-variant-numeric:tabular-nums;color:var(--accent);font-weight:600;font-size:12px}
  iframe{width:100%;height:500px;border:none;background:#fff;display:block}
  .err{padding:12px 16px;background:#2d1515;border:1px solid #5c2020;border-radius:var(--radius);color:#f87171;font-size:14px}

  .tb{padding:8px 12px;background:#0c0c14;border-top:1px solid var(--border);display:flex;flex-wrap:wrap;gap:5px;align-items:center}
  .tp{padding:2px 8px;border-radius:5px;font-size:10px;font-weight:500;display:inline-flex;align-items:center;gap:3px}
  .tp.md{background:var(--accent);color:#fff;font-weight:700;font-size:11px}
  .tp.sg{background:#1a1a2e;color:#8b8bb5}
  .tp .v{color:#a5b4fc;font-weight:700}.tp .tk{color:#555;font-size:9px}
  .tp.tot{background:#1e1030;color:#c4b5fd;font-weight:700}
  .tp.toks{background:#0f1a1a;color:#5eead4}.tp.wall{background:#1a1520;color:#d8b4fe}

  .race{display:flex;flex-direction:column;gap:16px;width:100%}
  .race-col{border:1px solid var(--border);border-radius:var(--radius);overflow:hidden;background:var(--surface);display:flex;flex-direction:column}
  .race-hdr{padding:10px 14px;background:#161622;border-bottom:1px solid var(--border);display:flex;align-items:center;justify-content:space-between;font-size:13px;gap:8px}
  .race-hdr .mn{font-weight:700;color:var(--accent);font-size:14px}.race-hdr .rt{font-variant-numeric:tabular-nums;color:var(--muted);font-size:11px}
  .race-body{flex:1;min-height:200px;position:relative}
  .race-body iframe{width:100%;height:600px;border:none;background:#fff}
  .race-body .re{padding:16px;color:#f87171;font-size:12px}
  .race-body .rw{padding:16px;color:var(--muted);font-size:12px;display:flex;align-items:center;gap:8px}
  .race-stat{padding:6px 10px;background:#0c0c14;border-top:1px solid var(--border);font-size:10px;color:var(--muted);display:flex;gap:8px;flex-wrap:wrap;align-items:center}
  .race-stat .v{color:#a5b4fc;font-weight:700}
  .race-rank{position:absolute;top:8px;right:8px;padding:2px 8px;border-radius:6px;font-size:11px;font-weight:700;z-index:1}
  .race-rank.r1{background:#065f46;color:#34d399}
  .race-rank.r2{background:#1e1b4b;color:#818cf8}
  .race-rank.r3{background:#451a03;color:#fb923c}
  .race-rank.r4{background:#1a1a1a;color:#9ca3af}
  .race-rank.r5{background:#1a1a1a;color:#6b7280}
  .race-rank.r6{background:#1a1a1a;color:#6b7280}

  .si{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--accent)}
  .spin{width:14px;height:14px;border:2px solid var(--border);border-top-color:var(--accent);border-radius:50%;animation:sp .7s linear infinite;flex-shrink:0}
  @keyframes sp{to{transform:rotate(360deg)}}
  .ld{display:flex;gap:5px;padding:16px}
  .ld span{width:8px;height:8px;border-radius:50%;background:var(--accent);animation:pu 1.4s ease-in-out infinite}
  .ld span:nth-child(2){animation-delay:.2s}.ld span:nth-child(3){animation-delay:.4s}
  @keyframes pu{0%,80%,100%{opacity:.3;transform:scale(.8)}40%{opacity:1;transform:scale(1)}}

  .empty{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:40px}
  .empty h2{font-size:24px;font-weight:700;background:linear-gradient(135deg,#6366f1,#a855f7,#ec4899);-webkit-background-clip:text;-webkit-text-fill-color:transparent}
  .empty p{font-size:14px;color:var(--muted);text-align:center;max-width:560px;line-height:1.6}
  .sugs{display:grid;grid-template-columns:1fr 1fr;gap:8px;max-width:560px;margin-top:4px}
  .sugs button{padding:12px 14px;background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);color:#aaa;font-size:13px;cursor:pointer;text-align:left;line-height:1.4;transition:.2s}
  .sugs button:hover{border-color:var(--accent);color:#ddd}

  .ia{padding:12px 20px 16px;border-top:1px solid var(--border);background:#0d0d14}
  .iw{display:flex;align-items:flex-end;gap:8px;max-width:800px;margin:0 auto;background:#161622;border-radius:14px;border:1px solid #2a2a3e;padding:4px 4px 4px 16px;transition:.2s}
  .iw:focus-within{border-color:var(--accent)}
  .iw textarea{flex:1;background:transparent;border:none;outline:none;color:var(--text);font-size:14px;line-height:1.5;resize:none;padding:10px 0;font-family:inherit;max-height:120px}
  .iw textarea::placeholder{color:#555}
  .sb{width:38px;height:38px;border-radius:10px;border:none;background:#1e1e2e;color:#444;cursor:default;display:flex;align-items:center;justify-content:center;flex-shrink:0;transition:.2s}
  .sb.on{background:linear-gradient(135deg,var(--accent),var(--accent2));color:#fff;cursor:pointer}
  .iftr{text-align:center;font-size:11px;color:#444;padding-top:5px}
</style>
</head>
<body>
<div class="hdr">
  <div class="logo">UI</div>
  <h1>Claude UI Studio</h1>
  <div class="modes">
    <button class="mbtn" data-m="single" onclick="setM('single',this)">Single-Pass</button>
    <button class="mbtn" data-m="two-pass" onclick="setM('two-pass',this)">Two-Pass</button>
    <button class="mbtn" data-m="data-parallel" onclick="setM('data-parallel',this)">Data-Parallel</button>
    <button class="mbtn on" data-m="multi-model" onclick="setM('multi-model',this)">Multi-Model Race</button>
  </div>
  <div class="hinfo" id="hi">Multi-Model Race</div>
</div>
<div class="model-bar show" id="model-bar">
  <span class="mb-label">Data:</span>
  <select id="data-model" style="background:#161622;color:var(--text);border:1px solid var(--border);border-radius:6px;padding:3px 8px;font-size:12px;font-family:inherit;cursor:pointer">
    <option value="haiku" selected>Haiku 4.5</option>
    <option value="openai">GPT-5-mini</option>
    <option value="openai-nano">GPT-5-nano</option>
    <option value="gemini">Gemini 3 Flash</option>
    <option value="gemini-pro">Gemini 3.1 Pro</option>
    <option value="mercury">Mercury 2</option>
  </select>
  <span class="mb-label" style="margin-left:8px">Race:</span>
  <label class="mchk"><input type="checkbox" value="haiku" checked><span class="mchk-name">Haiku 4.5</span></label>
  <label class="mchk"><input type="checkbox" value="openai"><span class="mchk-name">GPT-5-mini</span></label>
  <label class="mchk"><input type="checkbox" value="openai-nano"><span class="mchk-name">GPT-5-nano</span></label>
  <label class="mchk"><input type="checkbox" value="gemini" checked><span class="mchk-name">Gemini 3 Flash</span></label>
  <label class="mchk"><input type="checkbox" value="gemini-pro"><span class="mchk-name">Gemini 3.1 Pro</span></label>
  <label class="mchk"><input type="checkbox" value="mercury" checked><span class="mchk-name">Mercury 2</span></label>
</div>
<div class="msgs" id="msgs">
  <div class="empty" id="emp">
    <h2>What would you like to build?</h2>
    <p>Data is generated once, then injected into every app. Models write logic only — all records guaranteed. Multi-Model Race streams schema first so builds start while data is still generating.</p>
    <div class="sugs">
      <button onclick="go('Build a garden planner with 25+ plants showing type, sun needs, water frequency, growing season, and difficulty')">Garden planner with sun/water/type filters</button>
      <button onclick="go('Create a recipe book app with 20+ recipes showing cuisine, difficulty, prep time, dietary tags, and ingredients')">Recipe book with cuisine/diet filters</button>
      <button onclick="go('Make a movie database with 25+ films showing genre, year, rating, director, and runtime')">Movie database with genre/year/rating</button>
      <button onclick="go('Build a cryptocurrency dashboard with 20+ coins showing price, market cap, 24h change, sector, and volume')">Crypto dashboard with sector/cap filters</button>
    </div>
  </div>
</div>
<div class="ia">
  <div class="iw">
    <textarea id="inp" rows="1" placeholder="Describe the UI you want to build..." onkeydown="hk(event)" oninput="ar(this);ts()"></textarea>
    <button class="sb" id="sb" onclick="go()">
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
    </button>
  </div>
  <div class="iftr">OPENAI_API_KEY + GEMINI_API_KEY + INCEPTION_API_KEY env vars needed for Multi-Model Race</div>
</div>
<script>
const $=s=>document.querySelector(s),msgs=$('#msgs'),inp=$('#inp'),sb=$('#sb'),emp=$('#emp'),hi=$('#hi');
let hist=[],busy=false,mode='multi-model',lastDataRaw=null,lastDataParsed=null,currentAppData=null;
const EP={single:'/api/generate/single','two-pass':'/api/generate/two-pass','data-parallel':'/api/generate/data-parallel','multi-model':'/api/generate/multi-model'};

function setM(m,b){mode=m;document.querySelectorAll('.mbtn').forEach(x=>x.classList.remove('on'));b.classList.add('on');document.getElementById('model-bar').classList.toggle('show',m==='multi-model')}
function getSelectedModels(){return [...document.querySelectorAll('#model-bar input:checked')].map(c=>c.value)}
function ar(e){e.style.height='auto';e.style.height=Math.min(e.scrollHeight,120)+'px'}
function ts(){sb.classList.toggle('on',inp.value.trim()&&!busy)}
function hk(e){if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();go()}}
function esc(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')}
function fmtTime(ms){if(!ms)return '0ms';if(ms<1000)return ms+'ms';return (ms/1000).toFixed(1)+'s'}
function addU(t){if(emp)emp.remove();const d=document.createElement('div');d.className='m u';d.innerHTML='<div class="bbl">'+esc(t)+'</div>';msgs.appendChild(d);msgs.scrollTop=msgs.scrollHeight}
function startTimer(el){const t0=Date.now();el.textContent='0.0s';return setInterval(()=>{el.textContent=((Date.now()-t0)/1000).toFixed(1)+'s'},100)}

function dlData(){
  if(!lastDataRaw&&!lastDataParsed)return;
  const content=lastDataParsed?JSON.stringify(lastDataParsed,null,2):lastDataRaw;
  const blob=new Blob([content],{type:lastDataParsed?'application/json':'text/plain'});
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='app-data.'+(lastDataParsed?'json':'txt');a.click();URL.revokeObjectURL(a.href)
}
function viewRaw(){
  if(!lastDataRaw)return;
  const w=window.open('','_blank','width=900,height=600');
  w.document.write('<html><head><title>Raw Data</title><style>body{background:#111;color:#eee;font-family:monospace;white-space:pre-wrap;padding:20px;font-size:13px;line-height:1.5;word-break:break-all}</style></head><body>'+esc(lastDataRaw)+'</body></html>');
  w.document.close()
}

function mkDataCard(raw,parsed,timing,usage){
  lastDataRaw=raw;lastDataParsed=parsed;
  let h='<div class="dcard"><div class="dcard-hdr">';
  if(parsed){
    const nRec=parsed.rows?.length||parsed.data?.length||0;
    const nCols=parsed.cols?.length||0;
    h+='<span class="dcard-title">'+esc(parsed.title||'Data')+'</span>';
    h+='<span class="dcard-stat">'+nRec+' records'+(nCols?' &middot; '+nCols+' cols':'')+' &middot; '+(parsed.filters?.length||0)+' filters</span>';
    h+='<span class="dcard-ok">Parsed OK</span>';
  }else{
    h+='<span class="dcard-title">Data Generation</span><span class="dcard-fail">JSON Parse Failed</span>';
    h+='<span class="dcard-stat">'+(raw?.length||0)+' chars</span>';
  }
  h+='<span class="dcard-time">'+fmtTime(timing?.total)+'</span>';
  if(usage)h+='<span class="dcard-stat">'+(usage.output_tokens||0)+' tok</span>';
  h+='<button class="dl-btn" onclick="dlData()">Download '+(parsed?'JSON':'Raw')+'</button>';
  h+='<button class="dl-btn" onclick="viewRaw()">View Raw</button>';
  h+='</div>';
  const preview=raw?raw.slice(0,500)+(raw.length>500?'...':''):'';
  h+='<div class="dcard-preview">'+esc(preview)+'</div></div>';
  return h;
}

function timingH(t){
  let h='<div class="tb"><span class="tp md">'+esc(t.mode)+'</span>';
  for(const s of t.stages||[]){h+='<span class="tp sg">'+esc(s.name)+': <span class="v">'+fmtTime(s.total)+'</span> <span class="tk">('+s.tokens+' tok)</span></span>'}
  if(t.parallelWallTime!=null)h+='<span class="tp wall">Parallel wall: <span class="v">'+fmtTime(t.parallelWallTime)+'</span></span>';
  h+='<span class="tp tot">Total: '+fmtTime(t.total)+'</span>';
  h+='<span class="tp toks">'+(t.totalTokens?.input||0)+' in / '+(t.totalTokens?.output||0)+' out</span></div>';
  return h;
}

function openFull(srcHtml){
  const w=window.open('','','width='+screen.availWidth+',height='+screen.availHeight+',left=0,top=0,menubar=no,toolbar=no');
  if(w){w.document.write(srcHtml);w.document.close()}
}
function buildHTML(pkg,css,html,js){
  const a=pkg.theme?.accent||'#6366f1',a2=pkg.theme?.accent2||'#7c3aed';
  const ds=pkg.data?'window.APP_DATA='+JSON.stringify(pkg.data)+';':'';
  return '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><title>'+(pkg.title||'App')+'</title><style>*,*::before,*::after{margin:0;padding:0;box-sizing:border-box}:root{--bg:#0a0a0f;--surface:#141420;--surface2:#1a1a2e;--accent:'+a+';--accent2:'+a2+';--text:#e8e8f0;--muted:#888;--border:#1e1e2e;--radius:12px}body{font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;background:var(--bg);color:var(--text);min-height:100vh;line-height:1.5;-webkit-font-smoothing:antialiased}button{cursor:pointer;font-family:inherit}input,textarea,select{font-family:inherit}'+css+'</style></head><body>'+html+'<script>'+ds+js+'<\\/script></body></html>';
}

async function goStandard(prompt){
  const w=document.createElement('div');w.className='m ai';
  w.innerHTML='<div class="ld"><span></span><span></span><span></span></div>';
  msgs.appendChild(w);msgs.scrollTop=msgs.scrollHeight;
  let html='',pbox,ifr,stEl,timerEl,iv,dataCardAdded=false,dataIv,stdDataPkg=null;

  function mkP(){
    if(pbox)return;
    const d=document.createElement('div');d.className='pbox';
    d.innerHTML='<div class="tbar"><div class="st"></div><span class="timer"></span><div class="acts"><button onclick="openFull(this.closest(\\'.pbox\\').querySelector(\\'iframe\\').srcdoc)">Full Screen</button><button onclick="cp(this)">Copy HTML</button></div></div><iframe sandbox="allow-scripts allow-modals allow-same-origin" title="Preview"></iframe>';
    w.appendChild(d);
    pbox=d;ifr=d.querySelector('iframe');stEl=d.querySelector('.st');timerEl=d.querySelector('.timer');
    iv=startTimer(timerEl);
  }

  try{
    const res=await fetch(EP[mode],{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({prompt,history:mode==='single'?hist:[]})});
    const rdr=res.body.getReader(),dec=new TextDecoder();let buf='';
    while(true){
      const{done,value}=await rdr.read();if(done)break;
      buf+=dec.decode(value,{stream:true});
      const lines=buf.split('\\n');buf=lines.pop()||'';
      for(const ln of lines){
        if(!ln.startsWith('data: '))continue;
        try{
          const d=JSON.parse(ln.slice(6));
          if(d.t==='stage'){
            if(dataIv){clearInterval(dataIv);dataIv=null}
            if(!pbox){w.innerHTML=''}
            if(!dataCardAdded){
              const si=document.createElement('div');si.className='si';si.style.padding='12px';
              si.innerHTML='<div class="spin"></div>'+esc(d.name)+'<span class="timer" style="margin-left:auto"></span>';
              w.appendChild(si);dataIv=startTimer(si.querySelector('.timer'));
            }else{mkP();stEl.innerHTML='<div class="si"><div class="spin"></div>'+esc(d.name)+'</div>'}
            msgs.scrollTop=msgs.scrollHeight;
          }
          else if(d.t==='data-result'){
            if(dataIv){clearInterval(dataIv);dataIv=null}
            if(d.dataPkg){stdDataPkg=d.dataPkg;currentAppData=d.dataPkg.data}
            w.innerHTML='';
            w.insertAdjacentHTML('beforeend',mkDataCard(d.raw,d.parsed,d.timing,d.usage));
            dataCardAdded=true;msgs.scrollTop=msgs.scrollHeight;
          }
          else if(d.t==='d'){html+=d.text;mkP();stEl.textContent='Streaming...'}
          else if(d.t==='done'){
            if(iv)clearInterval(iv);mkP();
            ifr.srcdoc=html;stEl.textContent='Live Preview';
            if(timerEl)timerEl.textContent=fmtTime(d.timing?.total||0);
            ifr.addEventListener('load',()=>{try{const h=ifr.contentDocument.documentElement.scrollHeight;if(h>100)ifr.style.height=Math.min(Math.max(h,300),700)+'px'}catch(e){}})
            if(d.timing)pbox.insertAdjacentHTML('beforeend',timingH(d.timing));
            if(d.timing)hi.textContent=d.timing.mode+' · '+fmtTime(d.timing.total);
            if(mode==='single'){hist.push({role:'user',content:prompt});hist.push({role:'assistant',content:html})}
          }
          else if(d.t==='error'){
            if(iv)clearInterval(iv);if(dataIv)clearInterval(dataIv);
            if(!dataCardAdded){w.innerHTML=''}
            w.insertAdjacentHTML('beforeend','<div class="err">'+esc(d.msg)+'</div>');
            busy=false;ts();return;
          }
        }catch(e){}
      }
    }
  }catch(e){if(iv)clearInterval(iv);if(dataIv)clearInterval(dataIv);w.insertAdjacentHTML('beforeend','<div class="err">Connection error: '+esc(e.message)+'</div>')}
  busy=false;ts();msgs.scrollTop=msgs.scrollHeight;
}

// ── Multi-model race ─────────────────────────────────────────────
async function goMulti(prompt){
  const selModels=getSelectedModels();
  if(!selModels.length){alert('Select at least one model');busy=false;ts();return}

  const w=document.createElement('div');w.className='m ai';
  const dataModelName=document.getElementById('data-model').selectedOptions[0].text;
  w.innerHTML='<div class="si" style="padding:12px"><div class="spin"></div>Streaming schema + data with '+esc(dataModelName)+'...<span class="timer" style="margin-left:auto"></span></div>';
  msgs.appendChild(w);msgs.scrollTop=msgs.scrollHeight;

  const raceT0=Date.now();
  let raceTimerEl,raceIv,finishOrder=0,dataIv,raceDataPkg=null;
  const rankLabel=['1st','2nd','3rd','4th','5th','6th'],rankClass=['r1','r2','r3','r4','r5','r6'];
  const modelTimers={};
  const dtEl=w.querySelector('.timer');
  dataIv=startTimer(dtEl);

  // Queue: builds that finish before data is ready
  const pendingBuilds=[];
  let raceBoxReady=false;
  let firstBuildMs=null;

  function initRaceBox(){
    if(raceBoxReady)return;
    raceBoxReady=true;
    let cols='';
    selModels.forEach(id=>{
      const names={haiku:'Haiku 4.5',openai:'GPT-5-mini','openai-nano':'GPT-5-nano',gemini:'Gemini 3 Flash','gemini-pro':'Gemini 3.1 Pro',mercury:'Mercury 2'};
      cols+='<div class="race-col" id="rc-'+id+'"><div class="race-hdr"><span class="mn">'+esc(names[id]||id)+'</span><span class="rt" id="rt-'+id+'"><span class="timer" id="mt-'+id+'"></span></span></div><div class="race-body" id="rb-'+id+'"><div class="rw"><div class="spin"></div>Building...</div></div></div>';
    });
    w.insertAdjacentHTML('beforeend','<div class="pbox"><div class="tbar"><div class="st"><div class="si"><div class="spin"></div>Racing...</div></div><span class="timer"></span></div><div class="race" id="race-grid">'+cols+'</div></div>');
    raceTimerEl=w.querySelector('.pbox>.tbar>.timer');
    raceIv=startTimer(raceTimerEl);
    selModels.forEach(id=>{
      const el=document.getElementById('mt-'+id);
      if(el)modelTimers[id]=startTimer(el);
    });
    msgs.scrollTop=msgs.scrollHeight;
  }

  function renderBuild(d){
    const rank=finishOrder++;
    if(modelTimers[d.id])clearInterval(modelTimers[d.id]);
    const fullHtml=raceDataPkg?buildHTML(raceDataPkg,d.css||'',d.html||'',d.js||''):'';
    const body=document.getElementById('rb-'+d.id);
    if(body&&fullHtml){
      body.innerHTML='<div class="race-rank '+rankClass[rank]+'">'+rankLabel[rank]+'</div><iframe sandbox="allow-scripts allow-modals allow-same-origin" title="'+esc(d.name)+'"></iframe>';
      const ifr=body.querySelector('iframe');ifr.srcdoc=fullHtml;
      ifr.addEventListener('load',()=>{try{const h=ifr.contentDocument.documentElement.scrollHeight;if(h>100)ifr.style.height=Math.min(Math.max(h,300),600)+'px'}catch(e){}});
    }else if(body){body.innerHTML='<div class="rw"><div class="spin"></div>Waiting for data...</div>'}
    const cumMs=Date.now()-raceT0;
    if(firstBuildMs===null)firstBuildMs=cumMs;
    const relPct=rank===0?'baseline':'+'+Math.round(((cumMs-firstBuildMs)/firstBuildMs)*100)+'%';
    const relColor=rank===0?'#34d399':'#fb923c';
    const rt=document.getElementById('rt-'+d.id);
    if(rt)rt.innerHTML='Build: <span style="color:#a5b4fc;font-weight:700">'+fmtTime(d.timing.total)+'</span> &middot; Cumulative: <span style="color:#c4b5fd;font-weight:700">'+fmtTime(cumMs)+'</span> &middot; <span style="color:'+relColor+';font-weight:700">'+relPct+'</span>';
    const col=document.getElementById('rc-'+d.id);
    if(col)col.insertAdjacentHTML('beforeend','<div class="race-stat">Build: <span class="v">'+fmtTime(d.timing.total)+'</span> Cumulative: <span class="v">'+fmtTime(cumMs)+'</span> <span style="color:'+relColor+';font-weight:700">'+relPct+'</span> Tokens: <span class="v">'+d.usage.output_tokens+'</span> <button class="dl-btn" onclick="openFull(document.getElementById(\\'rb-'+d.id+'\\').querySelector(\\'iframe\\').srcdoc)">Full Screen</button></div>');
    msgs.scrollTop=msgs.scrollHeight;
  }

  try{
    const dataModelId=document.getElementById('data-model').value;
    const res=await fetch(EP[mode],{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({prompt,models:selModels,dataModel:dataModelId})});
    const rdr=res.body.getReader(),dec=new TextDecoder();let buf='';
    while(true){
      const{done,value}=await rdr.read();if(done)break;
      buf+=dec.decode(value,{stream:true});
      const lines=buf.split('\\n');buf=lines.pop()||'';
      for(const ln of lines){
        if(!ln.startsWith('data: '))continue;
        try{
          const d=JSON.parse(ln.slice(6));
          if(d.t==='stage'){
            if(dataIv){clearInterval(dataIv);dataIv=null}
            const si=w.querySelector('.si');
            if(si)si.innerHTML='<div class="spin"></div>'+esc(d.name)+'<span class="timer" style="margin-left:auto"></span>';
            const nt=w.querySelector('.si .timer');
            if(nt)dataIv=startTimer(nt);
          }
          else if(d.t==='schema-ready'){
            if(dataIv){clearInterval(dataIv);dataIv=null}
            // Schema detected — builds already started on server. Show timeline.
            w.innerHTML='';
            w.insertAdjacentHTML('beforeend','<div class="dcard" id="schema-card"><div class="dcard-hdr"><span class="dcard-ok">Schema ready in '+fmtTime(d.schemaMs)+'</span><span class="dcard-title">'+esc(d.schema.title||'')+'</span><span class="dcard-stat">'+((d.schema.cols||[]).length)+' fields · '+(d.schema.filters||[]).length+' filters</span></div><div class="dcard-hdr" style="border-top:1px solid var(--border);background:#0a0f0a"><span class="dcard-ok" style="color:#fbbf24">Builds started</span><span class="dcard-stat">while data rows still streaming...</span><span class="timer" id="data-stream-timer" style="color:var(--accent);font-weight:600;font-variant-numeric:tabular-nums"></span></div></div>');
            dataIv=startTimer(document.getElementById('data-stream-timer'));
            initRaceBox();
          }
          else if(d.t==='data-result'){
            if(dataIv){clearInterval(dataIv);dataIv=null}
            if(d.dataPkg){raceDataPkg=d.dataPkg;currentAppData=d.dataPkg.data}
            // Replace schema placeholder with full data card
            const oldCard=w.querySelector('.dcard');
            if(oldCard)oldCard.outerHTML=mkDataCard(d.raw,d.parsed,d.timing,d.usage);
            else w.insertAdjacentHTML('afterbegin',mkDataCard(d.raw,d.parsed,d.timing,d.usage));
            if(!raceBoxReady&&d.parsed)initRaceBox();
            // Flush any builds that arrived before data
            pendingBuilds.forEach(renderBuild);
            pendingBuilds.length=0;
            msgs.scrollTop=msgs.scrollHeight;
          }
          else if(d.t==='model-done'){
            if(!raceBoxReady)initRaceBox();
            if(raceDataPkg){
              renderBuild(d);
            }else{
              // Build done but data not ready yet — queue it
              pendingBuilds.push(d);
              if(modelTimers[d.id])clearInterval(modelTimers[d.id]);
              const body=document.getElementById('rb-'+d.id);
              const cumMs2=Date.now()-raceT0;
              if(body)body.innerHTML='<div class="rw"><div class="spin"></div>Built in '+fmtTime(d.timing.total)+' ('+fmtTime(cumMs2)+' cumulative) — waiting for data...</div>';
              const rt=document.getElementById('rt-'+d.id);
              if(rt)rt.innerHTML='Build: <span style="color:#a5b4fc;font-weight:700">'+fmtTime(d.timing.total)+'</span> &middot; Cumulative: <span style="color:#c4b5fd;font-weight:700">'+fmtTime(cumMs2)+'</span> &middot; waiting for data';
            }
          }
          else if(d.t==='model-error'){
            if(modelTimers[d.id])clearInterval(modelTimers[d.id]);
            const body=document.getElementById('rb-'+d.id);
            if(body)body.innerHTML='<div class="re">'+esc(d.error)+'</div>';
            const rt=document.getElementById('rt-'+d.id);
            if(rt){rt.textContent='failed';rt.style.color='#f87171'}
          }
          else if(d.t==='race-done'){
            if(raceIv)clearInterval(raceIv);raceIv=null;
            if(dataIv)clearInterval(dataIv);dataIv=null;
            Object.values(modelTimers).forEach(iv=>clearInterval(iv));
            if(raceTimerEl)raceTimerEl.textContent=fmtTime(d.total);
            // Build detailed timing bar
            const schemaT=d.schemaMs!=null?fmtTime(d.schemaMs):'n/a';
            const dataT=fmtTime(d.dataTiming.total);
            const buildTimes=(d.results||[]).filter(r=>r.timing).map(r=>r.timing.total);
            const fastestBuild=buildTimes.length?fmtTime(Math.min(...buildTimes)):'n/a';
            const slowestBuild=buildTimes.length?fmtTime(Math.max(...buildTimes)):'n/a';
            const st=w.querySelector('.st');
            if(st)st.innerHTML='<span style="color:var(--text);font-weight:700">Done</span>';
            // Insert timing summary bar after race grid
            const pbox=w.querySelector('.pbox');
            if(pbox)pbox.insertAdjacentHTML('beforeend','<div class="tb" style="flex-wrap:wrap;gap:6px 12px"><span class="tp md">Multi-Model Race</span><span class="tp sg">Schema: <span class="v">'+schemaT+'</span></span><span class="tp sg">Data gen: <span class="v">'+dataT+'</span></span><span class="tp sg">Fastest build: <span class="v">'+fastestBuild+'</span></span><span class="tp sg">Slowest build: <span class="v">'+slowestBuild+'</span></span><span class="tp tot">Total: '+fmtTime(d.total)+'</span><span class="tp toks">'+(d.dataTiming?.usage?.output_tokens||'')+' data tok</span></div>');
            hi.textContent='Multi-Model Race · '+fmtTime(d.total);
          }
          else if(d.t==='error'){
            if(raceIv)clearInterval(raceIv);if(dataIv)clearInterval(dataIv);
            Object.values(modelTimers).forEach(iv=>clearInterval(iv));
            w.insertAdjacentHTML('beforeend','<div class="err">'+esc(d.msg)+'</div>');
            busy=false;ts();return;
          }
        }catch(e){}
      }
    }
  }catch(e){if(raceIv)clearInterval(raceIv);if(dataIv)clearInterval(dataIv);w.insertAdjacentHTML('beforeend','<div class="err">Connection error: '+esc(e.message)+'</div>')}
  busy=false;ts();msgs.scrollTop=msgs.scrollHeight;
}

async function go(text){
  const prompt=text||inp.value.trim();
  if(!prompt||busy)return;
  inp.value='';ar(inp);ts();busy=true;
  lastDataRaw=null;lastDataParsed=null;
  addU(prompt);
  if(mode==='multi-model')return goMulti(prompt);
  return goStandard(prompt);
}

function cp(b){const i=b.closest('.pbox').querySelector('iframe');navigator.clipboard.writeText(i.srcdoc||'');b.textContent='Copied!';setTimeout(()=>b.textContent='Copy HTML',1500)}
</script>
</body>
</html>`;

app.listen(3000, () => {
  console.log("\\n  Claude UI Studio");
  console.log("  http://localhost:3000");
  console.log("  Modes: Single-Pass | Two-Pass | Data-Parallel | Multi-Model Race");
  console.log("  Models: Haiku 4.5 · GPT-5-mini · GPT-5-nano · Gemini 3 Flash · Gemini 3.1 Pro · Mercury 2 (selectable)");
  console.log("  Keys: ANTHROPIC" + (OPENAI_KEY ? " + OpenAI" : "") + (GEMINI_KEY ? " + Gemini" : "") + (INCEPTION_KEY ? " + Inception" : ""));
  console.log("");
});
