const fs = require('fs');
const path = require('path');
const { globSync } = require('glob');

const NOTES_DIR = 'src/site/notes';

// Helper to parse simple YAML/JSON frontmatter
function parseFrontmatter(content) {
    const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!match) return { frontmatter: {}, body: content };
    let raw = match[1].trim();
    let fm = {};
    if (raw.includes('\\|')) {
        raw = raw.replace(/\\\|/g, '|');
    }
    if (raw.startsWith('{') && raw.endsWith('}')) {
        try {
            fm = JSON.parse(raw);
        } catch (e) {
            // fallback
        }
    } else {
        raw.split('\n').forEach(line => {
            const idx = line.indexOf(':');
            if (idx > -1) {
                const key = line.slice(0, idx).trim();
                let val = line.slice(idx + 1).trim();
                if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
                    val = val.slice(1, -1);
                }
                fm[key] = val;
            }
        });
    }
    return { frontmatter: fm, body: content.slice(match[0].length) };
}

// Build index of notes for query evaluation.
// Prefere a VAULT (paridade com o Obsidian: as queries enxergam também notas
// não publicadas — ex.: TASKs de 01_Gestão sem dg-publish). Nota não publicada
// entra no índice mas rende texto simples em vez de wikilink (evita 404).
// Sem vault (Vercel), cai no índice de notas publicadas.
function buildNotesIndex() {
    const fromVault = fs.existsSync(VAULT_DIR);
    let files, baseDir, matter;
    if (fromVault) {
        matter = require('gray-matter');
        baseDir = VAULT_DIR;
        files = globSync(`${VAULT_DIR}/**/*.md`, { ignore: [`${VAULT_DIR}/.obsidian/**`, `${VAULT_DIR}/.trash/**`] });
    } else {
        baseDir = NOTES_DIR;
        files = globSync(`${NOTES_DIR}/**/*.md`);
    }
    const notes = [];

    files.forEach(filePath => {
        try {
            const rawContent = fs.readFileSync(filePath, 'utf8');
            let frontmatter;
            if (fromVault) {
                try { frontmatter = matter(rawContent).data || {}; } catch { frontmatter = {}; }
            } else {
                frontmatter = parseFrontmatter(rawContent).frontmatter;
            }

            const relPath = path.relative(baseDir, filePath);
            const folder = path.dirname(relPath) === '.' ? '' : path.dirname(relPath);
            const filename = path.basename(filePath, '.md');
            
            let tags = frontmatter.tags || [];
            if (typeof tags === 'string') tags = [tags];
            if (Array.isArray(tags)) {
                tags = tags.map(t => String(t).replace(/^#/, ''));
            }

            const title = frontmatter.title || filename;
            const permalink = frontmatter.permalink || `/${relPath.replace(/\.md$/, '')}/`;
            const published = fromVault ? fs.existsSync(path.join(NOTES_DIR, relPath)) : true;
            const fileLink = published ? `[[${relPath}\\|${title}]]` : `*${title}*`;

            let rawStatus = frontmatter.status || 'open';
            if (typeof rawStatus !== 'string') rawStatus = String(rawStatus);

            let rawPriority = frontmatter.priority || 'normal';
            if (typeof rawPriority !== 'string') rawPriority = String(rawPriority);

            notes.push({
                filePath,
                relPath,
                folder,
                filename,
                title,
                permalink,
                fileLink,
                tags,
                status: rawStatus.toLowerCase(),
                priority: rawPriority.toLowerCase(),
                due_date: frontmatter.due_date || frontmatter.due || '',
                completedDate: frontmatter.completedDate || frontmatter.completed || frontmatter.updated || '',
                created: frontmatter.created || '',
                modified: frontmatter.modified || frontmatter.updated || '',
                project: frontmatter.project || '',
                fm: frontmatter
            });
        } catch (err) {
            console.error(`Error indexing ${filePath}:`, err);
        }
    });

    return notes;
}

// Calculate Progress Bar HTML for a folder
function renderProgressBar(targetFolder, tagFilter, notes) {
    const tasks = notes.filter(n => {
        const matchesFolder = !targetFolder || n.relPath.startsWith(targetFolder) || n.folder.startsWith(targetFolder);
        if (!matchesFolder) return false;
        if (tagFilter && !n.tags.includes(tagFilter)) return false;
        return n.tags.includes('tipo/task');
    });

    const total = tasks.length;
    const done = tasks.filter(t => t.status === 'done').length;
    const percent = total > 0 ? Math.round((done * 100) / total) : 0;

    return `**${done}/${total} tasks** concluídas
<div style="background: #333; border-radius: 4px; overflow: hidden; height: 24px; margin-top: 0.5rem;">
  <div style="background: linear-gradient(90deg, #10b981, #059669); width: ${percent}%; height: 100%; display: flex; align-items: center; justify-content: center; color: white; font-weight: bold;">${percent}%</div>
</div>`;
}

// Célula "Projeto": extrai o label do wikilink ([[path|Label]] → Label) e
// escapa pipes restantes — pipe cru dentro de célula quebra a tabela markdown.
function projectLabel(project) {
    let p = Array.isArray(project) ? project[0] : project;
    if (!p) return '-';
    const wl = String(p).match(/\[\[([^\]|\\]+)(?:\\?\|([^\]]+))?\]\]/);
    if (wl) return wl[2] || wl[1].split('/').pop();
    return String(p).replace(/\|/g, '\\|');
}

// Datas ISO com hora ficam ilegíveis na tabela; corta para YYYY-MM-DD.
function shortDate(d) {
    if (!d) return '-';
    // YAML sem aspas → gray-matter entrega Date (UTC meia-noite); o dia
    // pretendido é o do ISO, não o local (UTC-3 recuaria um dia).
    if (d instanceof Date) return d.toISOString().slice(0, 10);
    return String(d).replace(/T.*$/, '');
}

// ── Avaliador DQL ────────────────────────────────────────────────────────────
// Traduz expressões Dataview (WHERE, colunas de TABLE) para JS e avalia contra
// o índice. Cobre a linguagem realmente usada nos dashboards: contains(tags),
// AND/OR/parênteses, status =/!=, date(today) ± dur(N unit), choice(...),
// colunas declaradas na query e SORT multi-chave com direção.

const DV_FIELDS = ['tags', 'status', 'priority', 'title', 'project', 'meeting_type',
    'due_date', 'completedDate', 'created', 'modified'];

function dvTranslate(expr) {
    let js = expr;
    js = js.replace(/date\(today\)\s*([+-])\s*dur\(\s*(\d+)\s*(day|week|month|year)s?\s*\)/gi,
        (m, op, num, unit) => {
            const d = new Date();
            const k = parseInt(num, 10) * (op === '-' ? -1 : 1);
            const u = unit.toLowerCase();
            if (u === 'day') d.setDate(d.getDate() + k);
            else if (u === 'week') d.setDate(d.getDate() + 7 * k);
            else if (u === 'month') d.setMonth(d.getMonth() + k);
            else d.setFullYear(d.getFullYear() + k);
            return `"${localYMD(d)}"`;
        });
    js = js.replace(/date\(today\)/gi, `"${localYMD(new Date())}"`);
    js = js.replace(/contains\(\s*tags\s*,/gi, 'n.tags.includes(');
    js = js.replace(/!=/g, '__NE__').replace(/>=/g, '__GE__').replace(/<=/g, '__LE__');
    js = js.replace(/(?<![<>=!])=(?!=)/g, '===');
    js = js.replace(/__NE__/g, '!==').replace(/__GE__/g, '>=').replace(/__LE__/g, '<=');
    js = js.replace(/\bAND\b/gi, '&&').replace(/\bOR\b/gi, '||');
    js = js.replace(/\bfile\./g, 'n.file.');
    for (const f of DV_FIELDS) {
        js = js.replace(new RegExp(`(?<![.\\w"'])${f}\\b`, 'g'), `n.${f}`);
    }
    return js;
}

const dvChoice = (cond, a, b) => (cond ? a : b);

// Contexto de avaliação por nota: datas normalizadas (YYYY-MM-DD ou null —
// null falha em qualquer comparação relacional, como no Dataview).
function dvContext(n) {
    const dateOrNull = v => { const s = shortDate(v); return s === '-' ? null : s; };
    return {
        tags: n.tags,
        status: n.status,
        priority: n.priority,
        title: n.title,
        project: projectLabel(n.project),
        meeting_type: (n.fm && n.fm.meeting_type) || null,
        due_date: dateOrNull(n.due_date),
        completedDate: dateOrNull(n.completedDate),
        created: dateOrNull(n.created),
        modified: dateOrNull(n.modified),
        file: { link: n.fileLink, folder: n.folder, name: n.filename },
    };
}

// Split por vírgula no nível 0 (respeita parênteses e aspas)
function splitTopLevel(str) {
    const parts = [];
    let depth = 0, inStr = false, cur = '';
    for (const ch of str) {
        if (ch === '"') inStr = !inStr;
        if (!inStr) {
            if (ch === '(') depth++;
            else if (ch === ')') depth--;
            else if (ch === ',' && depth === 0) { parts.push(cur.trim()); cur = ''; continue; }
        }
        cur += ch;
    }
    if (cur.trim()) parts.push(cur.trim());
    return parts;
}

// Evaluate Dataview DQL query against indexed notes
function evaluateQuery(queryStr, notes, docFolder, tasksIdx) {
    const lines = queryStr.split('\n').map(l => l.replace(/^(?:\s*>\s*)+/, '').trim()).filter(Boolean);
    const cleanQuery = lines.join(' ');

    // dataviewjs de barra de progresso
    if (/dv\.pages/i.test(cleanQuery) || /percent/i.test(cleanQuery)) {
        const folderMatch = cleanQuery.match(/dv\.pages\(\s*[`"']([^"']+)[`"']\s*\)/i);
        const folder = (folderMatch ? folderMatch[1] : docFolder).replace(/^"|"$/g, '');
        const tagMatch = cleanQuery.match(/includes\(\s*["']([^"']+)["']\s*\)/i);
        const tag = tagMatch ? tagMatch[1] : 'tipo/task';
        return renderProgressBar(folder, tag === 'tipo/task' ? null : tag, notes);
    }

    const isList = cleanQuery.toUpperCase().startsWith('LIST');
    const isTable = cleanQuery.toUpperCase().startsWith('TABLE');
    if (!isList && !isTable) return null;

    let fromFolder = '';
    const fromMatch = cleanQuery.match(/FROM\s+["']([^"']*)["']/i);
    if (fromMatch) fromFolder = fromMatch[1].replace(/^\.\/?$/, docFolder).replace(/\/$/, '');

    let limit = 50;
    const limitMatch = cleanQuery.match(/LIMIT\s+(\d+)/i);
    if (limitMatch) limit = parseInt(limitMatch[1], 10);

    // Tabela de progresso agregada (GROUP BY file.name + filter(rows)) → barra
    if (/GROUP\s+BY/i.test(cleanQuery) && /filter\(\s*rows/i.test(cleanQuery)) {
        return renderProgressBar(fromFolder || docFolder, null, notes);
    }

    // WHERE — expressão booleana completa
    let whereFn = null;
    const whereMatch = cleanQuery.match(/\bWHERE\s+(.*?)(?=\s+(?:SORT|LIMIT|GROUP)\b|$)/i);
    if (whereMatch) {
        try {
            whereFn = new Function('n', 'choice', `return !!(${dvTranslate(whereMatch[1])});`);
        } catch (e) {
            console.warn(`dataview: WHERE não suportado, ignorado: ${whereMatch[1]} (${e.message})`);
        }
    }

    let matched = notes.filter(n => {
        if (fromFolder && !n.relPath.startsWith(fromFolder) && !n.folder.startsWith(fromFolder)) return false;
        if (whereFn) {
            try { return whereFn(dvContext(n), dvChoice); } catch { return false; }
        }
        return true;
    });

    // SORT multi-chave com direção
    const sortMatch = cleanQuery.match(/\bSORT\s+(.*?)(?=\s+LIMIT\b|$)/i);
    if (sortMatch) {
        const pOrder = { critical: 4, alta: 3, high: 3, normal: 2, medium: 2, media: 2, low: 1, baixa: 1 };
        const keys = splitTopLevel(sortMatch[1]).map(k => {
            const m = k.match(/^(.*?)(?:\s+(ASC|DESC))?$/i);
            return { expr: m[1].trim(), dir: (m[2] || 'ASC').toUpperCase() === 'DESC' ? -1 : 1 };
        });
        const keyVal = (n, expr) => {
            const ctx = dvContext(n);
            if (/^priority$/i.test(expr)) return pOrder[ctx.priority] || 2;
            if (/^file\.name$/i.test(expr) || /split\(/i.test(expr)) return ctx.file.name;
            const f = DV_FIELDS.find(fld => new RegExp(`^${fld}$`, 'i').test(expr));
            return f ? (ctx[f] ?? '') : ctx.file.name;
        };
        matched.sort((a, b) => {
            for (const { expr, dir } of keys) {
                const va = keyVal(a, expr), vb = keyVal(b, expr);
                const c = typeof va === 'number' && typeof vb === 'number'
                    ? va - vb : String(va).localeCompare(String(vb));
                if (c) return c * dir;
            }
            return 0;
        });
    }

    matched = matched.slice(0, limit);

    if (isList) {
        return matched.length ? matched.map(n => `- ${n.fileLink}`).join('\n') : '*Sem resultados*';
    }

    // Estatística de checkboxes por nota (length(file.tasks...))
    if (/length\(\s*file\.tasks/i.test(cleanQuery)) {
        if (!tasksIdx) return null;
        const byPath = new Map();
        tasksIdx.forEach(t => {
            if (!byPath.has(t.path)) byPath.set(t.path, { total: 0, done: 0 });
            const s = byPath.get(t.path); s.total++; if (t.done) s.done++;
        });
        const rows = matched
            .map(n => ({ n, s: byPath.get(n.relPath) }))
            .filter(({ s }) => s && s.total > 0)
            .map(({ n, s }) => `| ${n.fileLink} | ${s.total} | ${s.done} | ${Math.round(s.done * 100 / s.total)}% |`);
        return `| Task | Total | Done | % |\n| --- | --- | --- | --- |\n` +
            (rows.length ? rows.join('\n') : '| *Sem resultados* | - | - | - |');
    }

    // Colunas declaradas na própria query
    const colsMatch = cleanQuery.match(/^TABLE(?:\s+WITHOUT\s+ID)?\s+(.*?)\s+FROM\b/i);
    const colDefs = colsMatch && colsMatch[1].trim()
        ? splitTopLevel(colsMatch[1]).map(c => {
            const m = c.match(/^(.*?)\s+as\s+"([^"]+)"$/i);
            return m ? { expr: m[1].trim(), header: m[2] } : { expr: c, header: c };
        })
        : [{ expr: 'file.link', header: 'Nota' }];

    const colFns = colDefs.map(({ expr, header }) => {
        if (/^file\.link$/i.test(expr)) return { header, fn: n => n.fileLink };
        try {
            const fn = new Function('n', 'choice', `return (${dvTranslate(expr)});`);
            return {
                header,
                fn: n => {
                    try {
                        const v = fn(dvContext(n), dvChoice);
                        if (v === null || v === undefined || v === '') return '-';
                        return String(v).replace(/T[\d:.]+.*$/, '').replace(/(?<!\\)\|/g, '\\|');
                    } catch { return '-'; }
                },
            };
        } catch {
            return { header, fn: () => '-' };
        }
    });

    const header = `| ${colFns.map(c => c.header).join(' | ')} |\n| ${colFns.map(() => '---').join(' | ')} |`;
    if (!matched.length) {
        return `${header}\n| *Sem resultados* ${'| - '.repeat(colFns.length - 1)}|`;
    }
    return `${header}\n` + matched.map(n => `| ${colFns.map(c => c.fn(n)).join(' | ')} |`).join('\n');
}

// ── Repair pass ──────────────────────────────────────────────────────────────
// Digital Garden v2.83.x: when a dataview query nested inside a callout fails
// to compile at publish time, the plugin replaces the ENTIRE note with just the
// failing block (frontmatter included). A published note that does not start
// with `---` is that corruption; rebuild it from the vault note (read-only),
// synthesizing the plugin-style JSON frontmatter and full-path wikilinks.
// Vercel builds run on already-repaired committed files (no vault there → skip).
const VAULT_DIR = process.env.MEGABRAIN_VAULT || '/home/davi/Documentos/Obsidian_Vaults/megabrain';

function repairCorruptedNotes() {
    if (!fs.existsSync(VAULT_DIR)) {
        console.log('Vault not found; skipping corruption repair pass.');
        return;
    }
    const matter = require('gray-matter');
    const vaultIndex = new Map(); // basename -> vault-relative path (sem .md)
    globSync(`${VAULT_DIR}/**/*.md`, { ignore: `${VAULT_DIR}/.obsidian/**` }).forEach(f => {
        const rel = path.relative(VAULT_DIR, f).replace(/\.md$/, '');
        const base = path.basename(rel);
        if (!vaultIndex.has(base)) vaultIndex.set(base, rel);
    });

    let repairedCount = 0;
    globSync(`${NOTES_DIR}/**/*.md`).forEach(filePath => {
        const published = fs.readFileSync(filePath, 'utf8');
        if (/^---\r?\n/.test(published)) return; // tem frontmatter → não corrompida

        const rel = path.relative(NOTES_DIR, filePath);
        const vaultPath = path.join(VAULT_DIR, rel);
        if (!fs.existsSync(vaultPath)) {
            console.warn(`Corrupted note has no vault source, left as-is: ${rel}`);
            return;
        }
        const { data: fm, content: vaultBody } = matter(fs.readFileSync(vaultPath, 'utf8'));
        if (fm['dg-publish'] !== true) {
            console.warn(`Vault source is not dg-publish, left as-is: ${rel}`);
            return;
        }

        // Wikilinks com caminho completo e pipe escapado, como o plugin emite.
        const body = vaultBody.replace(/(!?)\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g, (m, embed, target, label) => {
            let t = target.trim();
            if (!t.includes('/') && vaultIndex.has(t)) t = vaultIndex.get(t);
            return label !== undefined ? `${embed}[[${t}\\|${label}]]` : `${embed}[[${t}]]`;
        });

        const meta = { ...fm };
        let tags = Array.isArray(meta.tags) ? [...meta.tags] : (meta.tags ? [String(meta.tags)] : []);
        if (fm['dg-home'] === true && !tags.includes('gardenEntry')) tags.push('gardenEntry');
        meta.tags = tags;
        meta.permalink = '/' + rel.replace(/\.md$/, '') + '/';
        meta.dgPassFrontmatter = true;
        const fmJson = JSON.stringify(meta).replace(/\|/g, '\\|');

        fs.writeFileSync(filePath, `---\n${fmJson}\n---\n${body}`, 'utf8');
        console.log(`Repaired from vault: ${rel}`);
        repairedCount++;
    });
    console.log(`Repair pass complete. Restored ${repairedCount} corrupted notes.`);
}

// ── Tasks (plugin Obsidian Tasks) ────────────────────────────────────────────
// Compila blocos ```tasks (ex.: "Subtasks Gerais" dos dashboards) em listas de
// checkboxes — o plugin DG não os compila e o site mostrava a query crua. As
// subtasks vivem na vault (inclusive em notas não publicadas), então a extração
// lê a vault como o repair pass; sem vault (Vercel), os blocos já chegam
// compilados no conteúdo commitado e o passo é pulado.

function localYMD(d) {
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function buildTasksIndex() {
    if (!fs.existsSync(VAULT_DIR)) return null;
    const matter = require('gray-matter');
    const tasks = [];
    const checkboxRe = /^(?:[ \t]*>)*[ \t]*(?:[-*+]|\d+[.)])\s+\[(.)\]\s+(.+)$/;
    globSync(`${VAULT_DIR}/**/*.md`, { ignore: [`${VAULT_DIR}/.obsidian/**`, `${VAULT_DIR}/.trash/**`] }).forEach(f => {
        let raw;
        try { raw = fs.readFileSync(f, 'utf8'); } catch { return; }
        if (!/\[[ xX/-]\]/.test(raw)) return;
        const rel = path.relative(VAULT_DIR, f);
        let fm = {};
        try { fm = matter(raw).data || {}; } catch { /* frontmatter inválido */ }
        const filename = path.basename(rel, '.md');
        // useFilenameAsScheduledDate: true na config do plugin
        const fnameDate = (filename.match(/^(\d{4}-\d{2}-\d{2})/) || [])[1] || '';
        let inCode = false;
        raw.split(/\r?\n/).forEach(line => {
            if (/^(?:[ \t]*>)*[ \t]*```/.test(line)) { inCode = !inCode; return; }
            if (inCode) return;
            const m = line.match(checkboxRe);
            if (!m) return;
            const status = m[1];
            const text = m[2].trim().replace(/\s*\^[A-Za-z0-9-]+$/, '');
            const grab = (emoji) => (text.match(new RegExp(emoji + '\\s*(\\d{4}-\\d{2}-\\d{2})')) || [])[1] || '';
            tasks.push({
                status,
                done: status.toLowerCase() === 'x',
                cancelled: status === '-',
                text,
                path: rel,
                filename,
                tags: (text.match(/#[\p{L}\w/-]+/gu) || []).map(t => t.slice(1)),
                priority: text.includes('🔺') ? 5 : text.includes('⏫') ? 4 : text.includes('🔼') ? 3
                    : text.includes('⏬') ? 0 : text.includes('🔽') ? 1 : 2,
                due: grab('📅'),
                scheduled: grab('⏳') || fnameDate,
                start: grab('🛫'),
                doneDate: grab('✅'),
                fileMeta: { frontmatter: fm },
                published: fs.existsSync(path.join(NOTES_DIR, rel)),
            });
        });
    });
    return tasks;
}

function evaluateTasksQuery(queryStr, allTasks) {
    const now = new Date();
    const today = localYMD(now);
    const dow = (now.getDay() + 6) % 7; // 0 = segunda
    const monday = new Date(now); monday.setDate(now.getDate() - dow);
    const sunday = new Date(monday); sunday.setDate(monday.getDate() + 6);
    const nextMonday = new Date(monday); nextMonday.setDate(monday.getDate() + 7);
    const [weekStart, weekEnd, nextWeekStart] = [monday, sunday, nextMonday].map(localYMD);

    let matched = allTasks.filter(t => !t.cancelled);
    const sorts = [];
    let groupBy = null;
    let limit = 50;

    const lines = queryStr.split('\n')
        .map(l => l.replace(/^(?:\s*>\s*)+/, '').trim())
        .filter(l => l && !l.startsWith('#'));
    for (const line of lines) {
        const l = line.toLowerCase();
        let m;
        if (l === 'not done') matched = matched.filter(t => !t.done);
        else if (l === 'done') matched = matched.filter(t => t.done);
        else if (l === 'done after this week') matched = matched.filter(t => t.done && t.doneDate && t.doneDate > weekEnd);
        else if (l === 'done before next week') matched = matched.filter(t => t.done && t.doneDate && t.doneDate < nextWeekStart);
        else if (l === 'due today') matched = matched.filter(t => t.due === today);
        else if (l === 'due this week') matched = matched.filter(t => t.due && t.due >= weekStart && t.due <= weekEnd);
        else if (l === 'scheduled today') matched = matched.filter(t => t.scheduled === today);
        else if ((m = l.match(/^path includes (.+)$/))) matched = matched.filter(t => t.path.toLowerCase().includes(m[1]));
        else if ((m = l.match(/^tags? includes? #?(.+)$/))) matched = matched.filter(t => t.tags.some(tag => tag.toLowerCase().includes(m[1])));
        else if ((m = line.match(/^filter by function (.+)$/i))) {
            try {
                const fn = new Function('task', `return (${m[1]});`);
                matched = matched.filter(t => {
                    try { return fn({ ...t, file: { cachedMetadata: t.fileMeta, path: t.path } }); }
                    catch { return true; }
                });
            } catch (e) { console.warn(`tasks: filter by function ignorado (${e.message})`); }
        }
        else if ((m = l.match(/^sort by (\w+)/))) sorts.push(m[1]);
        else if (l.startsWith('group by filename')) groupBy = 'filename';
        else if ((m = l.match(/^limit(?: to)? (\d+)/))) limit = parseInt(m[1], 10);
        else if (l.startsWith('hide ') || l.startsWith('show ') || l.startsWith('short')) { /* apresentação */ }
        else console.warn(`tasks: linha de query não suportada, ignorada: "${line}"`);
    }

    const cmp = {
        priority: (a, b) => b.priority - a.priority,
        filename: (a, b) => a.filename.localeCompare(b.filename),
        due: (a, b) => (a.due || '9999').localeCompare(b.due || '9999'),
        start: (a, b) => (a.start || '9999').localeCompare(b.start || '9999'),
    };
    matched.sort((a, b) => {
        for (const s of sorts) { const c = (cmp[s] || (() => 0))(a, b); if (c) return c; }
        return 0;
    });
    matched = matched.slice(0, limit);

    const renderTask = t => {
        const text = t.text.replace(/\[\[([^\]|\n]+)\|/g, '[[$1\\|');
        const backlink = t.published ? ` [[${t.path}\\|(${t.filename})]]` : ` *(${t.filename})*`;
        return `- [${t.done ? 'x' : ' '}] ${text}${backlink}`;
    };

    if (!matched.length) return '*0 tarefas*';
    if (groupBy === 'filename') {
        const groups = new Map();
        matched.forEach(t => { if (!groups.has(t.filename)) groups.set(t.filename, []); groups.get(t.filename).push(t); });
        return [...groups.entries()].map(([name, ts]) => `**${name}**\n${ts.map(renderTask).join('\n')}`).join('\n\n');
    }
    return matched.map(renderTask).join('\n');
}

// Process markdown files
function processFiles() {
    console.log(`Scanning for markdown files in ${NOTES_DIR}...`);
    repairCorruptedNotes();
    const notes = buildNotesIndex();
    console.log(`Indexed ${notes.length} notes.`);
    const tasksIdx = buildTasksIndex();
    console.log(tasksIdx ? `Indexed ${tasksIdx.length} vault tasks.` : 'Vault not found; skipping tasks compilation.');

    const files = globSync(`${NOTES_DIR}/**/*.md`);
    let modifiedCount = 0;

    // 1. Process ```dataview and ```dataviewjs code blocks
    // Prefixo de callout multi-nível (`> > `): o `^` só ancora uma vez e o
    // grupo `(?:[ \t]*>)*` consome quantos níveis de quote existirem.
    const blockRegex = /^((?:[ \t]*>)*[ \t]*)```dataview(?:js)?[ \t]*\n([\s\S]*?)```/gm;

    // 2. Process Dataview error HTML blocks (<pre class="dataview dataview-error"> or error placeholder)
    const errorBlockRegex = /((?:^[ \t]*>[ \t]*)*)(?:<pre class="dataview dataview-error">[\s\S]*?<\/pre>|<div class="dataview-error-placeholder">[\s\S]*?<\/div>)/gm;

    files.forEach(filePath => {
        try {
            let content = fs.readFileSync(filePath, 'utf8');
            let original = content;

            // Sanitise invalid frontmatter escapes \| -> |
            const frontmatterMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
            if (frontmatterMatch) {
                const originalFm = frontmatterMatch[1];
                if (originalFm.includes('\\|')) {
                    const newFm = originalFm.replace(/\\\|/g, '|');
                    content = content.replace(originalFm, newFm);
                }
            }

            const relDir = path.dirname(path.relative(NOTES_DIR, filePath));

            // Replace raw dataview blocks
            content = content.replace(blockRegex, (match, quotePrefix, queryBody) => {
                const calloutPrefix = quotePrefix ? quotePrefix.trimEnd() + ' ' : '';
                const rendered = evaluateQuery(queryBody, notes, relDir, tasksIdx);

                if (!rendered) return match;

                const prefixedLines = rendered.split('\n').map(l => `${calloutPrefix}${l}`).join('\n');
                return `${prefixedLines}\n${calloutPrefix}\n${calloutPrefix}{ .block-language-dataview}`;
            });

            // Replace ```tasks blocks (plugin Tasks) with rendered checkbox lists
            if (tasksIdx) {
                const tasksBlockRegex = /^((?:[ \t]*>)*[ \t]*)```tasks[ \t]*\n([\s\S]*?)```/gm;
                content = content.replace(tasksBlockRegex, (match, quotePrefix, queryBody) => {
                    const calloutPrefix = quotePrefix ? quotePrefix.trimEnd() + ' ' : '';
                    const rendered = evaluateTasksQuery(queryBody, tasksIdx);
                    if (rendered == null) return match;
                    const prefixedLines = rendered.split('\n').map(l => `${calloutPrefix}${l}`).join('\n');
                    return `${prefixedLines}\n${calloutPrefix}\n${calloutPrefix}{ .block-language-tasks}`;
                });
            }

            // Replace dataview error HTML placeholders ONLY if inside a "Progresso Global" section
            const progressoErrorRegex = /((?:[ \t]*>)*[ \t]*[!\[]\w+[\+]?\s*Progresso Global[\s\S]*?)((?:[ \t]*>)*[ \t]*)(?:<pre class="dataview dataview-error">[\s\S]*?<\/pre>|<div class="dataview-error-placeholder">[\s\S]*?<\/div>)/gm;

            content = content.replace(progressoErrorRegex, (match, header, quotePrefix) => {
                const calloutPrefix = quotePrefix ? quotePrefix.trimEnd() + ' ' : '';
                const progressBar = renderProgressBar(relDir, null, notes);
                const prefixedLines = progressBar.split('\n').map(l => `${calloutPrefix}${l}`).join('\n');
                return `${header}${prefixedLines}\n${calloutPrefix}\n${calloutPrefix}{ .block-language-dataview}`;
            });

            if (content !== original) {
                fs.writeFileSync(filePath, content, 'utf8');
                console.log(`Processed Dataview queries in: ${filePath}`);
                modifiedCount++;
            }
        } catch (err) {
            console.error(`Error processing ${filePath}:`, err);
        }
    });

    console.log(`Processing complete. Modified ${modifiedCount} files.`);
}

processFiles();
