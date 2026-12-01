/**
 * i18n-preview.mjs — 生成「不编译也能看」的俄语界面静态预览。
 *
 * 用法：node tools/i18n-preview.mjs
 * 产物：preview/settings.ru.html、preview/popup.ru.html（去掉 <script>，注入 <base>
 *       指向 dist，样式照常生效）
 *
 * 为什么按「与运行时同一份字典、同一套匹配规则」来做：预览若自己另写一套替换，
 * 它就只能证明「字典里有条目」，证明不了「界面上真的会变成俄语」。这里复用
 * 精确匹配 + 模板规则（与 dist/scripts/i18n.js 等价的最小实现），并列出**没被替换**的
 * 中文——那就是用户上线后会看到的中文。
 */
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const DIST = path.join(ROOT, "src-tauri", "dist");
const OUT = path.join(ROOT, "preview");
const CJK = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

const sandbox = { window: {} };
const dict = (() => {
  vm.runInNewContext(fs.readFileSync(path.join(DIST, "i18n", "ru.js"), "utf8"), sandbox);
  return sandbox.window.I18N_DATA.ru;
})();

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/* 与 dist/scripts/i18n.js 等价的模板规则（两类占位符：${expr} 与 {}）。 */
const HOLE_RE = /\$\{[^}]*\}|\{\}/g;
const rules = Object.keys(dict)
  .filter((zh) => zh.includes("${") || zh.includes("{}"))
  .map((zh) => {
    const holes = zh.match(HOLE_RE) || [];
    const literal = zh.replace(HOLE_RE, "");
    if (!holes.length || literal.replace(/[^\u4e00-\u9fff]/g, "").length < 2) return null;
    const parts = zh.split(HOLE_RE);
    let pattern = "^";
    for (let i = 0; i < parts.length; i++) {
      pattern += escapeRe(parts[i]);
      if (i < parts.length - 1) pattern += "(.+?)";
    }
    pattern += "$";
    return { re: new RegExp(pattern, "s"), holes, ru: dict[zh] };
  })
  .filter(Boolean)
  .sort((a, b) => b.re.source.length - a.re.source.length);

function translate(text) {
  const key = text.trim();
  if (!key) return text;
  if (dict[key]) return text.replace(key, dict[key]);
  for (const rule of rules) {
    const m = rule.re.exec(key);
    if (!m) continue;
    let out = rule.ru;
    for (let i = 0; i < rule.holes.length; i++) {
      const pos = out.indexOf(rule.holes[i]);
      if (pos < 0) break;
      out = out.slice(0, pos) + m[i + 1] + out.slice(pos + rule.holes[i].length);
    }
    return text.replace(key, out);
  }
  return text;
}

const leftovers = new Set();

function localize(html) {
  // 1. 文本节点（跳过 script/style 内容）
  let masked = html.replace(/<script[\s\S]*?<\/script>/gi, (m) => m.replace(/[^\n]/g, " "));
  masked = masked.replace(/<style[\s\S]*?<\/style>/gi, (m) => m.replace(/[^\n]/g, " "));
  let out = "";
  let last = 0;
  const re = />([^<>]+)</g;
  let m;
  while ((m = re.exec(masked))) {
    const raw = m[1];
    const start = m.index + 1;
    out += html.slice(last, start);
    if (CJK.test(raw) && !/^\s*$/.test(raw)) {
      const next = translate(raw);
      if (CJK.test(next)) leftovers.add(raw.trim());
      out += next;
    } else {
      out += raw;
    }
    last = start + raw.length;
  }
  out += html.slice(last);

  // 2. 可翻译属性
  out = out.replace(/\b(title|placeholder|aria-label|alt)="([^"]*)"/g, (all, name, value) => {
    if (!CJK.test(value)) return all;
    const next = translate(value);
    if (CJK.test(next)) leftovers.add(value.trim());
    return `${name}="${next}"`;
  });

  return out;
}

/* --tab=<data-tab>：切换激活的标签页后再出预览（导航与内容两处都要换）。
 * 只改 class 与 aria，不碰文本——这样看到的仍是「运行时同一份字典」的结果。 */
const tabArg = process.argv.find((a) => a.startsWith("--tab="));
const activeTab = tabArg ? tabArg.slice("--tab=".length) : null;

function activateTab(html) {
  if (!activeTab) return html;
  let out = html
    .replace('class="win-nav-item is-selected"', 'class="win-nav-item"')
    .replace(new RegExp(`class="win-nav-item" data-tab="${activeTab}"`), `class="win-nav-item is-selected" data-tab="${activeTab}"`)
    .replace('class="tab-content active"', 'class="tab-content"')
    .replace(`class="tab-content" id="tab-${activeTab}"`, `class="tab-content active" id="tab-${activeTab}"`);
  // 页头标题由 settings.js 在切换标签时写入（预览里脚本被移除）⇒ 这里按导航标签补上
  const m = out.match(new RegExp(`data-tab="${activeTab}"[\\s\\S]*?<span class="label">([^<]*)</span>`));
  if (m) {
    out = out.replace(/(<div class="win-nav-page-header" id="page-header">)[^<]*(<\/div>)/, `$1${m[1]}$2`);
  }
  return out;
}

fs.mkdirSync(OUT, { recursive: true });
for (const page of ["settings.html", "popup.html"]) {
  const src = fs.readFileSync(path.join(DIST, page), "utf8");
  let html = activateTab(localize(src));
  html = html.replace(/<script[\s\S]*?<\/script>/gi, "<!-- scripts removed in preview -->");
  html = html.replace('<meta charset="UTF-8">', '<meta charset="UTF-8">\n  <base href="../src-tauri/dist/">');
  html = html.replace('<html lang="zh-CN">', '<html lang="ru">');
  const suffix = activeTab ? `.${activeTab}` : "";
  const file = path.join(OUT, page.replace(".html", `.ru${suffix}.html`));
  fs.writeFileSync(file, html, "utf8");
  console.log(`写成 ${path.relative(ROOT, file)}`);
}

console.log(`\n未被替换的中文：${leftovers.size} 条`);
for (const s of [...leftovers].slice(0, 25)) console.log("  " + s);
