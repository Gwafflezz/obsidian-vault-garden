/*
 * taskmeta — dado global do Eleventy (roda no build, a cada deploy).
 * Lê o frontmatter das notas de tarefa JÁ PUBLICADAS (src/site/notes) — o
 * plugin exporta o frontmatter inteiro (dgPassFrontmatter:true), então
 * priority/scheduled/due/recurrence estão disponíveis.
 *
 * Retorna uma STRING JSON (com "<" escapado p/ não quebrar o <script> que a
 * embute). É embutido inline em cada página por components/taskLists.njk, então
 * o transform roda SÍNCRONO, sem fetch (sem flash, sem espera de rede).
 * Automático: publicar uma task nova pelo plugin já a inclui no próximo build.
 */
const fs = require("fs");
const path = require("path");

const NOTES_DIR = path.join(__dirname, "..", "notes");

function walk(dir, acc) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return acc; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, acc);
    else if (e.isFile() && e.name.endsWith(".md")) acc.push(full);
  }
  return acc;
}

function parseFrontmatter(content) {
  const m = content.match(/^---\n([\s\S]*?)\n---/);
  if (!m) return null;
  const jsonish = m[1].replace(/\\\|/g, "|"); // \| inválido nos wikilinks
  try { return JSON.parse(jsonish); } catch (e) { /* fallback abaixo */ }
  const raw = m[1];
  const s = (k) => { const x = raw.match(new RegExp('"' + k + '":"((?:[^"\\\\]|\\\\.)*)"')); return x ? x[1].replace(/\\(.)/g, "$1") : undefined; };
  return {
    title: s("title"), status: s("status"), priority: s("priority"),
    due_date: s("due_date"), scheduled: s("scheduled"),
    recurrence: s("recurrence"), completedDate: s("completedDate"),
    tags: (raw.match(/"tags":\[([^\]]*)\]/) || [, ""])[1],
  };
}

function isTask(fm, base) {
  if (/_TASK_/i.test(base)) return true;
  const tags = fm && fm.tags;
  if (Array.isArray(tags)) return tags.some((t) => /(^|\/)task$/i.test(String(t)));
  if (typeof tags === "string") return /tipo\/task/i.test(tags);
  return false;
}
function pick(v) { return v === undefined || v === null || v === "" ? null : String(v); }

module.exports = function () {
  const files = walk(NOTES_DIR, []);
  const meta = {};
  for (const f of files) {
    let content;
    try { content = fs.readFileSync(f, "utf8"); } catch (e) { continue; }
    const fm = parseFrontmatter(content);
    if (!fm) continue;
    const base = path.basename(f, ".md");
    if (!isTask(fm, base)) continue;
    meta[base] = {
      title: pick(fm.title),
      status: pick(fm.status),
      priority: pick(fm.priority),
      due: pick(fm.due_date),
      scheduled: pick(fm.scheduled),
      recurrence: pick(fm.recurrence),
      completed: pick(fm.completedDate),
    };
  }
  // string JSON com "<" escapado (evita quebrar o <script> de embed)
  return JSON.stringify(meta).replace(/</g, "\\u003c");
};
