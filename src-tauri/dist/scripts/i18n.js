/* i18n.js — 运行时本地化层（gettext 风格：以中文原文为键，按当前语言替换）
 * 加载序 0/N · 提供：window.t(原文, 参数?) / window.I18N（getLocale/setLocale/apply）
 * 依赖：dist/i18n/*.js（数据，必须先加载）、DOM、可选 window.__TAURI__.core（取后端语言）
 * 位置：两页 `common.js` **之前**执行（此后 common.js 仍是 1/N 口径，本文件不占编号）。
 *
 * 判据一：文本替换必须保持「原文可逆」——每个节点的中文原文只记一次，
 *   切回 zh 时按原文还原；否则语言来回切换会叠加替换。
 * 判据二：动态渲染（toast / 设备卡片 / 对话框）由 MutationObserver 兜底，
 *   调用点不逐个改；替换结果与当前值相同即不再写，避免自触发死循环。 */
(function () {
  "use strict";

  window.I18N_DATA = window.I18N_DATA || {};
  const DATA = window.I18N_DATA;
  const ATTRS = ["title", "placeholder", "aria-label", "alt"];
  const CJK = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

  const zhText = new WeakMap();
  const lastText = new WeakMap();
  const zhAttr = new WeakMap();
  const lastAttr = new WeakMap();
  let locale = "zh";
  let observer = null;
  let silent = 0;
  let templateRules = null;
  let templateCache = null;

  function escapeRe(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  /* 字典里有 21 条「源码字面量含 ${...}」的模板：运行时值已被插值，永远做不成精确匹配。
   * 这里把它们编译成「前缀 + 捕获组 + 后缀」的规则，按最长规则优先命中，
   * 再把捕获到的实参填回译文的同名占位符。⇒ 调用点不必逐个改成 t()。 */
  /* 模板键有两类占位符：`${expr}`（JS 模板字面量）与 `{}`（Rust format! 模板，
   * 后端拼好后经 IPC 落到 DOM）。两者的运行时值都已被插值 ⇒ 精确匹配必失效，
   * 这里统一编译成「前缀 + 捕获组 + 后缀」。 */
  const HOLE_RE = /\$\{[^}]*\}|\{\}/g;
  const CJK_ONLY = /[^\u4e00-\u9fff]/g;

  function buildTemplateRules() {
    const rules = [];
    const d = dict();
    if (!d) return rules;
    for (const zh of Object.keys(d)) {
      if (!zh.includes("${") && !zh.includes("{}")) continue;
      const holes = zh.match(HOLE_RE) || [];
      if (!holes.length) continue;
      // 判据：字面部分至少要留 2 个汉字，否则「音量 {}」这类规则会退化成
      // 「以中文前缀开头的一切文本」，过度匹配比漏译更难查。
      const literal = zh.replace(HOLE_RE, "");
      if (literal.replace(CJK_ONLY, "").length < 2) continue;
      const parts = zh.split(HOLE_RE);
      let pattern = "^";
      for (let i = 0; i < parts.length; i++) {
        pattern += escapeRe(parts[i]);
        if (i < parts.length - 1) pattern += "(.+?)";
      }
      pattern += "$";
      try {
        rules.push({ re: new RegExp(pattern, "s"), holes, ru: d[zh] });
      } catch (e) {
        console.error("i18n: 模板规则编译失败", zh, e);
      }
    }
    rules.sort((a, b) => b.re.source.length - a.re.source.length);
    return rules;
  }

  function translateTemplate(src) {
    if (!templateRules) templateRules = buildTemplateRules();
    for (const rule of templateRules) {
      const m = rule.re.exec(src);
      if (!m) continue;
      let out = rule.ru;
      for (let i = 0; i < rule.holes.length; i++) {
        const pos = out.indexOf(rule.holes[i]);
        if (pos < 0) break;
        out = out.slice(0, pos) + m[i + 1] + out.slice(pos + rule.holes[i].length);
      }
      return out;
    }
    return null;
  }

  function normalize(code) {
    const v = String(code || "").toLowerCase();
    if (v.startsWith("ru")) return "ru";
    if (v.startsWith("zh")) return "zh";
    return "";
  }

  function dict() {
    if (locale === "zh") return null;
    const d = DATA[locale];
    return d && typeof d === "object" ? d : null;
  }

  function translate(src) {
    const d = dict();
    if (!d || !src) return src;
    const hit = d[src];
    if (typeof hit === "string" && hit) return hit;
    if (!templateCache) templateCache = new Map();
    if (templateCache.has(src)) return templateCache.get(src);
    const viaTemplate = translateTemplate(src);
    const result = viaTemplate === null ? src : viaTemplate;
    templateCache.set(src, result);
    return result;
  }

  /* 保留首尾空白：替换只作用于去掉空白的核心文本，排版间距不被吃掉。 */
  function render(raw) {
    if (!raw) return raw;
    const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(raw);
    const core = m[2];
    if (!core || !CJK.test(core)) return raw;
    return m[1] + translate(core) + m[3];
  }

  function applyText(node) {
    const cur = node.nodeValue;
    if (!cur || !cur.trim()) return;
    // 脚本/样式内容也是文本节点：源码不该被字典命中（单行脚本例外风险）
    const parent = node.parentElement;
    if (parent && (parent.tagName === "SCRIPT" || parent.tagName === "STYLE")) return;
    // data-i18n 元素由 applyDataI18n 管理：覆盖层不得再动它，否则两家各写一次会互相覆盖
    if (parent && parent.hasAttribute && parent.hasAttribute("data-i18n")) return;
    let zh = zhText.get(node);
    // 判定「当前值是不是我们自己写的」必须比对**上次写入值**，不能比对当前语言的译文：
    // 切语言时当前值仍是上一门语言，拿新译文去比会把它误认成新的原文（原文就此丢失）。
    if (zh === undefined) {
      zh = cur;
      zhText.set(node, zh);
    } else if (cur !== lastText.get(node) && cur !== zh) {
      zh = cur;
      zhText.set(node, zh);
    }
    const next = render(zh);
    lastText.set(node, next);
    if (cur === next) return;
    silent++;
    node.nodeValue = next;
    silent--;
  }

  function applyAttrs(el) {
    let map = zhAttr.get(el);
    let applied = lastAttr.get(el);
    for (const name of ATTRS) {
      if (!el.hasAttribute(name)) continue;
      if (el.hasAttribute("data-i18n-" + name)) continue;
      if (!map) {
        map = new Map();
        zhAttr.set(el, map);
      }
      if (!applied) {
        applied = new Map();
        lastAttr.set(el, applied);
      }
      const cur = el.getAttribute(name);
      if (!map.has(name)) {
        map.set(name, cur);
      } else if (cur !== applied.get(name) && cur !== map.get(name)) {
        map.set(name, cur);
      }
      const src = map.get(name);
      const next = translate(src);
      applied.set(name, next);
      if (cur === next) continue;
      silent++;
      el.setAttribute(name, next);
      silent--;
    }
  }

  /* data-i18n 显式标注：元素文本 = 字典键（键就是中文原文）。
   * 与「覆盖层」的分工：覆盖层靠「文本 == 键」自动命中，适合既有页面；
   * 显式标注适合「文本会被 JS 重写」「同一段文字在不同位置需要不同译法」的节点。
   * 两者重叠时以 data-i18n 为准：覆盖层跳过这些元素（见 applyText 的父节点判断）。 */
  const DATA_ATTRS = {
    title: "data-i18n-title",
    placeholder: "data-i18n-placeholder",
    "aria-label": "data-i18n-aria-label",
    alt: "data-i18n-alt",
  };

  function applyDataI18n(root) {
    const scope = root || document.body;
    if (!scope) return;
    const visit = (el) => {
      if (el.hasAttribute && el.hasAttribute("data-i18n")) {
        const key = el.getAttribute("data-i18n");
        if (key) {
          const next = translate(key);
          if (el.textContent !== next) {
            silent++;
            el.textContent = next;
            silent--;
          }
        }
      }
      if (!el.hasAttribute) return;
      for (const name of Object.keys(DATA_ATTRS)) {
        const holder = DATA_ATTRS[name];
        if (!el.hasAttribute(holder)) continue;
        const key = el.getAttribute(holder);
        if (!key) continue;
        const next = translate(key);
        if (el.getAttribute(name) !== next) {
          silent++;
          el.setAttribute(name, next);
          silent--;
        }
      }
    };
    if (scope.nodeType === Node.ELEMENT_NODE) visit(scope);
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_ELEMENT);
    let node = walker.nextNode();
    while (node) {
      visit(node);
      node = walker.nextNode();
    }
  }

  function apply(root) {
    const scope = root || document.body;
    if (!scope) return;
    if (scope.nodeType === Node.TEXT_NODE) {
      applyText(scope);
      return;
    }
    if (scope.nodeType === Node.ELEMENT_NODE) applyAttrs(scope);
    if (scope.nodeType === Node.ELEMENT_NODE || scope === document.body) applyDataI18n(scope);
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      if (node.nodeType === Node.TEXT_NODE) applyText(node);
      else applyAttrs(node);
      node = walker.nextNode();
    }
    if (document.title && document.title.trim()) {
      const titleZh = zhText.get(document) || document.title;
      if (!zhText.has(document)) zhText.set(document, titleZh);
      const next = render(titleZh);
      if (document.title !== next) document.title = next;
    }
  }

  function startObserver() {
    if (observer || typeof MutationObserver !== "function") return;
    observer = new MutationObserver((records) => {
      if (silent > 0) return;
      for (const r of records) {
        if (r.type === "childList") {
          for (const n of r.addedNodes) {
            if (n.nodeType === Node.TEXT_NODE) applyText(n);
            else if (n.nodeType === Node.ELEMENT_NODE) apply(n);
          }
        } else if (r.type === "characterData") {
          applyText(r.target);
        } else if (r.type === "attributes") {
          applyAttrs(r.target);
        }
      }
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ATTRS,
    });
  }

  function setLocale(code) {
    const next = normalize(code) || "zh";
    locale = next;
    templateRules = null;
    templateCache = null;
    document.documentElement.lang = next === "ru" ? "ru" : "zh-CN";
    try {
      window.localStorage.setItem("peritray.lang", next);
    } catch (e) {
      // 隐私模式/配额满：语言仍在本进程生效，只是下次首帧不再预取
    }
    apply(document.body);
    try {
      window.dispatchEvent(new CustomEvent("i18n-changed", { detail: { locale: next } }));
    } catch (e) {
      console.error("i18n: dispatch i18n-changed failed", e);
    }
  }

  function t(src, params) {
    let out = translate(src == null ? "" : String(src));
    if (params && typeof params === "object") {
      for (const k of Object.keys(params)) {
        out = out.split("{" + k + "}").join(String(params[k]));
      }
    }
    return out;
  }

  /* 俄语复数：1 → one，2–4 → few，其余 → many（11–14 归 many）。 */
  function tn(n, forms) {
    if (locale !== "ru" || !forms) return t(n === 1 ? forms.one : forms.many);
    const abs = Math.abs(Number(n) || 0) % 100;
    const last = abs % 10;
    if (abs > 10 && abs < 20) return t(forms.many);
    if (last === 1) return t(forms.one);
    if (last >= 2 && last <= 4) return t(forms.few);
    return t(forms.many);
  }

  const I18N = {
    getLocale: () => locale,
    setLocale,
    t,
    tn,
    apply,
  };

  window.I18N = I18N;
  window.t = t;
  window.tn = tn;

  /* 首帧语言：先按缓存/系统语言猜，避免「先中文再俄语」的闪烁；
   * 后端配置到达后以配置为准（syncFromBackend）。 */
  function guessLocale() {
    let cached = "";
    try {
      cached = window.localStorage.getItem("peritray.lang") || "";
    } catch (e) {
      cached = "";
    }
    return normalize(cached) || normalize(navigator.language) || "zh";
  }

  function syncFromBackend() {
    const core = window.__TAURI__ && window.__TAURI__.core;
    if (!core || typeof core.invoke !== "function") return;
    core
      .invoke("get_locale")
      .then((value) => {
        const next = normalize(value);
        if (next && next !== locale) setLocale(next);
      })
      .catch(() => {});
  }

  /* 设置页切换语言后，其它已打开的窗口（弹窗/设置）靠这条事件同步。 */
  function listenLocaleChanged() {
    const ev = window.__TAURI__ && window.__TAURI__.event;
    if (!ev || typeof ev.listen !== "function") return;
    ev.listen("locale-changed", (event) => {
      const next = normalize(event && event.payload);
      if (next && next !== locale) setLocale(next);
    }).catch(() => {});
  }

  const initial = guessLocale();
  if (initial === "ru") {
    locale = "ru";
    document.documentElement.lang = "ru";
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      apply(document.body);
      startObserver();
      syncFromBackend();
      listenLocaleChanged();
    });
  } else {
    apply(document.body);
    startObserver();
    syncFromBackend();
    listenLocaleChanged();
  }
})();
