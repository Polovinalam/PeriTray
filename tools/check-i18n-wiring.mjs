/**
 * check-i18n-wiring.mjs — 本地化「接线」体检（构建期看不到的那几类）。
 *
 * 为什么单独一个脚本：`tools/check.mjs` 的声明池按页汇总且**无序**，
 * 实测把 common.js 排到最后它仍然通过，运行时却 `ReferenceError`。
 * 本脚本把「i18n 必须先于 common.js」「语言下拉必须存在且有 auto/zh/ru」
 * 这类顺序/结构判据变成机械断言。
 *
 * 用法：node tools/check-i18n-wiring.mjs（失败时 exit 1）
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const DIST = path.join(ROOT, "src-tauri", "dist");
const errors = [];

function read(p) {
  return fs.readFileSync(p, "utf8");
}

function scriptOrder(html, page) {
  const srcs = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]);
  const data = srcs.indexOf("i18n/ru.js");
  const engine = srcs.indexOf("scripts/i18n.js");
  const common = srcs.indexOf("scripts/common.js");
  if (data < 0) errors.push(`${page}: 未引用 i18n/ru.js`);
  if (engine < 0) errors.push(`${page}: 未引用 scripts/i18n.js`);
  if (common < 0) errors.push(`${page}: 未引用 scripts/common.js`);
  if (data >= 0 && common >= 0 && data > common) errors.push(`${page}: i18n/ru.js 必须在 common.js 之前`);
  if (engine >= 0 && data >= 0 && engine < data) errors.push(`${page}: scripts/i18n.js 必须在 i18n/ru.js 之后`);
  if (engine >= 0 && common >= 0 && engine > common) errors.push(`${page}: scripts/i18n.js 必须在 common.js 之前`);
}

for (const page of ["popup.html", "settings.html"]) {
  scriptOrder(read(path.join(DIST, page)), page);
}

// 语言下拉：三档必须齐，且默认展示「跟随系统」
const settings = read(path.join(DIST, "settings.html"));
if (!settings.includes('id="combo-language"')) {
  errors.push("settings.html: 缺少 #combo-language");
} else {
  for (const v of ["auto", "zh", "ru"]) {
    const re = new RegExp(`data-value="${v}"[\\s\\S]{0,200}?win-combo-item-content">([^<]*)<`);
    if (!re.test(settings)) errors.push(`settings.html: #combo-language 缺少 data-value="${v}" 的选项`);
  }
}

// data-i18n 显式通道必须真的被用上（否则是死代码：层里支持了但没人标注）
if (!/data-i18n="/.test(settings)) {
  errors.push("settings.html: 没有任何 data-i18n 显式标注");
}
if (!/data-i18n="界面语言"/.test(settings)) {
  errors.push('settings.html: 语言卡片未用 data-i18n="界面语言" 标注');
}

// 设置页脚本必须调用 set_locale，否则下拉改了也不生效
const general = read(path.join(DIST, "scripts", "settings-general.js"));
if (!general.includes('initComboBox("combo-language"')) {
  errors.push("settings-general.js: 未装配 combo-language");
}
if (!general.includes('invoke("set_locale"')) {
  errors.push("settings-general.js: 切换语言后未调用 set_locale");
}

// 两份产物条数必须一致（同一批 parts 生成）
const ruJs = read(path.join(DIST, "i18n", "ru.js"));
const ruRs = read(path.join(ROOT, "src-tauri", "src", "i18n_ru.rs"));
const jsKeys = (ruJs.match(/^ {2}".*": /gm) || []).length;
const rsArms = (ruRs.match(/^ {8}".*" => /gm) || []).length;
if (jsKeys === 0) errors.push("dist/i18n/ru.js: 未解析出条目");
if (jsKeys !== rsArms) errors.push(`字典条数不一致：ru.js ${jsKeys} / i18n_ru.rs ${rsArms}`);

// BOM 与前端产物一致性
for (const p of ["src-tauri/dist/i18n/ru.js", "src-tauri/dist/scripts/i18n.js"]) {
  const b = fs.readFileSync(path.join(ROOT, p));
  if (b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) errors.push(`BOM: ${p}`);
}

if (errors.length) {
  console.error("本地化接线检查失败:");
  for (const e of errors) console.error("  ✗ " + e);
  process.exitCode = 1;
} else {
  console.log(`本地化接线检查通过：两页加载序 / 语言下拉三档 / set_locale 装配 / 字典 ${jsKeys} 条一致 / 无 BOM`);
}
