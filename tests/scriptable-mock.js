// A small stand-in for Scriptable's widget APIs, so widgets/Planner.js can run on a
// computer: in tests (does every widget build without errors?) and to render
// rough HTML previews. It is not Scriptable; it just records what the script asks for.

import { readFileSync } from 'node:fs';

const FAMILY_SIZE = {
  small: [158, 158], medium: [338, 158], large: [338, 354], extraLarge: [715, 330],
  accessoryRectangular: [160, 72], accessoryInline: [240, 20], accessoryCircular: [72, 72],
};

export function makeMock({ dark = false, now = new Date(), keychain = {}, fetch = null } = {}) {
  const pick = (c) => (c && c.dyn ? (dark ? c.dark : c.light) : c);
  class Color {
    constructor(hex, alpha = 1) { this.hex = hex; this.alpha = alpha; }
    static dynamic(light, darkC) { return { dyn: true, light, dark: darkC }; }
    static white() { return new Color('#ffffff'); }
    static black() { return new Color('#000000'); }
    static clear() { return new Color('#000000', 0); }
  }
  const css = (c) => {
    c = pick(c);
    if (!c) return 'inherit';
    const h = c.hex.replace('#', '');
    const n = parseInt(h.length === 3 ? h.split('').map((x) => x + x).join('') : h, 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${c.alpha})`;
  };
  class Font {
    constructor(size, weight) { this.size = size; this.weight = weight; }
    static systemFont(s) { return new Font(s, 400); }
    static mediumSystemFont(s) { return new Font(s, 500); }
    static semiboldSystemFont(s) { return new Font(s, 600); }
    static boldSystemFont(s) { return new Font(s, 700); }
  }
  class Size { constructor(w, h) { this.width = w; this.height = h; } }
  class Rect { constructor(x, y, w, h) { Object.assign(this, { x, y, width: w, height: h }); } }
  class Point { constructor(x, y) { this.x = x; this.y = y; } }
  class Path {
    constructor() { this.d = ''; }
    addRoundedRect(r, rx, ry) { this.d += `<rect x="${r.x}" y="${r.y}" width="${r.width}" height="${r.height}" rx="${rx}" ry="${ry}"/>`; this.rect = r; this.rx = rx; }
  }
  class DrawContext {
    constructor() { this.ops = []; this.fill = null; this.textColor = null; this.font = Font.systemFont(12); this.paths = []; }
    setFillColor(c) { this.fill = c; }
    setTextColor(c) { this.textColor = c; }
    setFont(f) { this.font = f; }
    setTextAlignedLeft() {}
    setTextAlignedRight() {}
    fillRect(r) { this.ops.push(`<rect x="${r.x}" y="${r.y}" width="${r.width}" height="${r.height}" fill="${css(this.fill)}"/>`); }
    fillEllipse(r) { this.ops.push(`<ellipse cx="${r.x + r.width / 2}" cy="${r.y + r.height / 2}" rx="${r.width / 2}" ry="${r.height / 2}" fill="${css(this.fill)}"/>`); }
    addPath(p) { this.paths.push(p); }
    fillPath() { for (const p of this.paths) this.ops.push(`<rect x="${p.rect.x}" y="${p.rect.y}" width="${p.rect.width}" height="${p.rect.height}" rx="${p.rx}" fill="${css(this.fill)}"/>`); this.paths = []; }
    drawTextInRect(t, r) {
      const esc = String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
      this.ops.push(`<foreignObject x="${r.x}" y="${r.y}" width="${r.width}" height="${r.height}"><div xmlns="http://www.w3.org/1999/xhtml" style="font:${this.font.weight} ${this.font.size}px -apple-system,Helvetica,Arial;color:${css(this.textColor)};overflow:hidden;line-height:1.2;height:100%;word-break:break-word">${esc}</div></foreignObject>`);
    }
    getImage() {
      const { width, height } = this.size;
      return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${this.ops.join('')}</svg>`, size: this.size };
    }
  }
  const SYMBOL = { circle: '○', 'checkmark.circle.fill': '✔' };
  class SFSymbol { static named(n) { return { image: { symbol: n } }; } }

  class Node {
    constructor(kind) { this.kind = kind; this.children = []; this.layout = 'v'; this.spacing = 0; this.padding = null; }
    addStack() { const s = new Node('stack'); this.children.push(s); return s; }
    addText(t) { const n = new Node('text'); n.value = String(t); n.lineLimit = 0; this.children.push(n); return n; }
    addImage(img) { const n = new Node('image'); n.img = img; this.children.push(n); n.applyFittingContentMode = () => {}; return n; }
    addSpacer(n) { const s = new Node('spacer'); s.length = n; this.children.push(s); return s; }
    layoutHorizontally() { this.layout = 'h'; }
    layoutVertically() { this.layout = 'v'; }
    centerAlignContent() { this.center = true; }
    setPadding(t, l, b, r) { this.padding = [t, l, b, r]; }
  }
  class ListWidget extends Node {
    constructor() { super('widget'); }
    async presentSmall() {}
    async presentMedium() {}
    async presentLarge() {}
  }

  const files = {};
  const globals = {
    Color, Font, Size, Rect, Point, Path, DrawContext, SFSymbol, ListWidget,
    Device: { isUsingDarkAppearance: () => dark },
    Keychain: { contains: (k) => k in keychain, get: (k) => keychain[k], set: (k, v) => { keychain[k] = v; } },
    FileManager: { local: () => ({
      documentsDirectory: () => '/docs', joinPath: (a, b) => `${a}/${b}`,
      writeString: (p, s) => { files[p] = s; }, readString: (p) => files[p], fileExists: (p) => p in files,
    }) },
    Request: class {
      constructor(url) { this.url = url; }
      async loadString() { if (!fetch) throw new Error('offline'); const r = await fetch(this); this.response = { statusCode: r.status }; return r.body; }
    },
    Pasteboard: { paste: () => '' },
    Script: { setWidget: (w) => { globals.__widget = w; }, complete: () => {} },
    config: { runsInWidget: true, widgetFamily: 'medium' },
    args: { widgetParameter: 'day' },
  };
  // Freeze "now" for the script's `new Date()`.
  const RealDate = Date;
  globals.Date = class extends RealDate {
    constructor(...a) { if (a.length) super(...a); else super(now.getTime()); }
    static now() { return now.getTime(); }
  };

  const render = (w, family) => {
    const [W, H] = FAMILY_SIZE[family] || [338, 158];
    const nodeHtml = (n, parentLayout) => {
      if (n.kind === 'spacer') {
        return n.length == null ? '<div style="flex:1 1 0"></div>' : `<div style="flex:0 0 ${n.length}px"></div>`;
      }
      if (n.kind === 'text') {
        const f = n.font || Font.systemFont(12);
        const clamp = n.lineLimit ? `display:-webkit-box;-webkit-line-clamp:${n.lineLimit};-webkit-box-orient:vertical;overflow:hidden;` : '';
        const nowrap = n.lineLimit === 1 ? 'white-space:nowrap;text-overflow:ellipsis;display:block;overflow:hidden;' : clamp;
        return `<div style="font:${f.weight} ${f.size}px -apple-system,Helvetica,Arial;color:${css(n.textColor)};${nowrap}min-width:0;line-height:1.25">${n.value.replace(/</g, '&lt;')}</div>`;
      }
      if (n.kind === 'image') {
        if (n.img.svg) return `<div style="flex:1 1 0;min-height:0;display:flex;align-items:flex-start;justify-content:center">${n.img.svg.replace('<svg ', '<svg style="max-width:100%;max-height:100%" preserveAspectRatio="xMidYMin meet" ')}</div>`;
        const s = n.imageSize || { width: 14, height: 14 };
        return `<div style="width:${s.width}px;height:${s.height}px;flex:0 0 auto;color:${css(n.tintColor)};font-size:${s.height}px;line-height:${s.height}px;text-align:center">${SYMBOL[n.img.symbol] || '●'}</div>`;
      }
      const pad = n.padding ? `padding:${n.padding.map((p) => p + 'px').join(' ')};` : '';
      const size = n.size ? `width:${n.size.width}px;height:${n.size.height}px;flex:0 0 auto;` : '';
      const bg = n.backgroundColor ? `background:${css(n.backgroundColor)};` : '';
      const rad = n.cornerRadius ? `border-radius:${n.cornerRadius}px;` : '';
      const dir = n.layout === 'h' ? 'row' : 'column';
      const align = n.center ? 'align-items:center;' : n.layout === 'h' ? 'align-items:flex-start;' : '';
      return `<div style="display:flex;flex-direction:${dir};gap:${n.spacing || 0}px;${align}${pad}${size}${bg}${rad}min-width:0;${parentLayout === 'v' && n.layout === 'h' ? 'width:100%;' : ''}">${n.children.map((c) => nodeHtml(c, n.layout)).join('')}</div>`;
    };
    const pad = w.padding || [16, 16, 16, 16];
    const bg = css(w.backgroundColor || Color.dynamic(new Color('#ffffff'), new Color('#1c1c1e')));
    return `<div style="width:${W}px;height:${H}px;box-sizing:border-box;border-radius:22px;background:${bg};padding:${pad.map((p) => p + 'px').join(' ')};display:flex;flex-direction:column;overflow:hidden;box-shadow:0 2px 12px rgba(0,0,0,.18)">${w.children.map((c) => nodeHtml(c, 'v')).join('')}</div>`;
  };
  return { globals, render, files };
}

/** Load widgets/Planner.js with the mock and return its helpers. */
export async function loadScript(mock) {
  const src = readFileSync(new URL('../widgets/Planner.js', import.meta.url), 'utf8');
  const hook = {};
  const g = mock.globals;
  const names = Object.keys(g).filter((k) => !k.startsWith('__'));
  const fn = new Function(...names, '__hook', `globalThis.__PLANNER_TEST__ = __hook; return (async () => {\n${src}\n})();`);
  await fn(...names.map((k) => g[k]), hook);
  delete globalThis.__PLANNER_TEST__;
  return hook.exports;
}
