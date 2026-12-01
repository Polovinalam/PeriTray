/**
 * i18n-dom-selftest.mjs — 用最小 DOM 桩跑一遍 dist/scripts/i18n.js，验证替换层本身。
 *
 * 为什么需要：仓库没有前端单测，而 i18n.js 是纯运行时逻辑（构建期闸门看不见）。
 * 判据（可证伪：删掉 i18n.js 的 apply/原文记忆，下列断言必红）：
 *   1. 静态文本 "设置" → "Настройки"；
 *   2. 可翻译属性 title="刷新" → "Открыть заново"（字典值以实际为准，不断言具体串）；
 *   3. 切回 zh 后文本**还原**为原文（原文记忆而非二次替换）；
 *   4. MutationObserver 新增的节点同样被替换；
 *   5. <script> 内的文本不被改动；\n *   6. data-i18n / data-i18n-title 显式标注同样生效且可还原。
 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import assert from "node:assert/strict";

const ROOT = path.resolve(import.meta.dirname, "..");
const DIST = path.join(ROOT, "src-tauri", "dist");

const TEXT = 3;
const ELEMENT = 1;

class FakeText {
  constructor(value) {
    this.nodeType = TEXT;
    this.nodeValue = value;
    this.parentElement = null;
  }
}

class FakeElement {
  constructor(tagName) {
    this.nodeType = ELEMENT;
    this.tagName = tagName.toUpperCase();
    this.childNodes = [];
    this.attrs = new Map();
    this.parentElement = null;
  }
  append(...nodes) {
    for (const n of nodes) {
      n.parentElement = this;
      this.childNodes.push(n);
    }
  }
  hasAttribute(name) {
    return this.attrs.has(name);
  }
  getAttribute(name) {
    return this.attrs.has(name) ? this.attrs.get(name) : null;
  }
  setAttribute(name, value) {
    this.attrs.set(name, String(value));
  }
  get textContent() {
    return this.childNodes
      .map((n) => (n.nodeType === TEXT ? n.nodeValue : n.textContent || ""))
      .join("");
  }
  set textContent(value) {
    const t = new FakeText(String(value));
    t.parentElement = this;
    this.childNodes = [t];
  }
}

function textNode(value) {
  return new FakeText(value);
}

const doc = {
  readyState: "complete",
  title: "设置 - 外设监控",
  documentElement: { lang: "zh-CN" },
  addEventListener() {},
  createTreeWalker(root, whatToShow) {
    const wantText = (whatToShow & 4) !== 0;
    const wantElement = (whatToShow & 1) !== 0;
    const queue = [];
    (function walk(node) {
      for (const child of node.childNodes || []) {
        if (child.nodeType === TEXT && wantText) queue.push(child);
        if (child.nodeType === ELEMENT && wantElement) queue.push(child);
        if (child.nodeType === ELEMENT) walk(child);
      }
    })(root);
    let i = 0;
    return { nextNode: () => (i < queue.length ? queue[i++] : null) };
  },
};

const body = new FakeElement("body");
doc.body = body;

const span = new FakeElement("span");
span.append(textNode("设置"));
const button = new FakeElement("button");
button.setAttribute("title", "刷新");
const script = new FakeElement("script");
script.append(textNode("设置"));
// data-i18n 显式标注的两个形态：文本 + 属性
const tagged = new FakeElement("span");
tagged.setAttribute("data-i18n", "设置");
tagged.textContent = "设置";
const taggedAttr = new FakeElement("button");
taggedAttr.setAttribute("data-i18n-title", "刷新");
taggedAttr.setAttribute("title", "刷新");
body.append(span, button, script, tagged, taggedAttr);

let observerCallback = null;
class FakeMutationObserver {
  constructor(cb) {
    observerCallback = cb;
  }
  observe() {}
  disconnect() {}
}

const storage = new Map();
const window = {
  document: doc,
  navigator: { language: "ru-RU" },
  localStorage: {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, v),
  },
  dispatchEvent() {},
  addEventListener() {},
};

const context = vm.createContext({
  window,
  document: doc,
  navigator: window.navigator,
  localStorage: window.localStorage,
  Node: { TEXT_NODE: TEXT, ELEMENT_NODE: ELEMENT },
  NodeFilter: { SHOW_ELEMENT: 1, SHOW_TEXT: 4 },
  MutationObserver: FakeMutationObserver,
  CustomEvent: class {
    constructor(type, init) {
      this.type = type;
      this.detail = init && init.detail;
    }
  },
  console,
  setTimeout,
  WeakMap,
  Map,
  Object,
  String,
  Number,
  Math,
});

vm.runInContext(fs.readFileSync(path.join(DIST, "i18n", "ru.js"), "utf8"), context);
vm.runInContext(fs.readFileSync(path.join(DIST, "scripts", "i18n.js"), "utf8"), context);

const ru = context.window.I18N_DATA.ru;
assert.equal(span.childNodes[0].nodeValue, ru["设置"], "静态文本未被替换");
assert.equal(button.getAttribute("title"), ru["刷新"], "title 未被替换");
assert.equal(script.childNodes[0].nodeValue, "设置", "script 内文本被误改");
assert.equal(doc.documentElement.lang, "ru", "html lang 未更新");

// data-i18n：文本与属性两个形态
assert.equal(tagged.textContent, ru["设置"], "data-i18n 文本未被替换");
assert.equal(taggedAttr.getAttribute("title"), ru["刷新"], "data-i18n-title 未被替换");

// 切回中文：必须还原原文，而不是「把俄语再翻译一次」
context.window.I18N.setLocale("zh");
assert.equal(span.childNodes[0].nodeValue, "设置", "切回 zh 未还原原文");
assert.equal(tagged.textContent, "设置", "data-i18n 节点切回 zh 未还原");
assert.equal(taggedAttr.getAttribute("title"), "刷新", "data-i18n-title 切回 zh 未还原");

// 再切俄语 + 动态新增节点：MutationObserver 路径
context.window.I18N.setLocale("ru");
const added = textNode("已连接");
const holder = new FakeElement("div");
holder.append(added);
body.append(holder);
observerCallback([{ type: "childList", addedNodes: [holder] }]);
assert.equal(added.nodeValue, ru["已连接"], "动态节点未被观察器替换");

// 模板串：源码字面量含 ${e}，运行时已被插值 ⇒ 走「前缀+捕获组」规则
const tplNode = textNode("加载失败: boom");
const tplHolder = new FakeElement("p");
tplHolder.append(tplNode);
body.append(tplHolder);
observerCallback([{ type: "childList", addedNodes: [tplHolder] }]);
assert.equal(
  tplNode.nodeValue,
  ru["加载失败: ${e}"].split("${e}").join("boom"),
  "模板串未被规则替换",
);

// Rust format! 风格模板（{} 占位符，后端拼好后经 IPC 落到 DOM）
const braceKey = "连接失败（{}）。请确认手机在附近且蓝牙已开启";
const braceNode = textNode("连接失败（code 5）。请确认手机在附近且蓝牙已开启");
const braceHolder = new FakeElement("p");
braceHolder.append(braceNode);
body.append(braceHolder);
observerCallback([{ type: "childList", addedNodes: [braceHolder] }]);
assert.equal(
  braceNode.nodeValue,
  ru[braceKey].split("{}").join("code 5"),
  "{} 模板未被规则替换",
);

// 反例：字典里没有的句子必须原样保留（规则不得过度匹配）
const unknownNode = textNode("这是一句没有译文的话");
const unknownHolder = new FakeElement("p");
unknownHolder.append(unknownNode);
body.append(unknownHolder);
observerCallback([{ type: "childList", addedNodes: [unknownHolder] }]);
assert.equal(unknownNode.nodeValue, "这是一句没有译文的话", "未知句子被误改");

console.log("i18n DOM selftest: 13/13 断言通过");
