// Novara product page: draws the live editor previews and points the download buttons at the latest release.
(() => {
  "use strict";

  const NS = "http://www.w3.org/2000/svg";
  const REDUCED = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const $ = (id) => document.getElementById(id);
  const f = (n) => (Math.round(n * 10) / 10).toString();
  const LINE = 20;
  const HANDLE_OFF = 16;

  // ---------- SVG helpers (shapes and routing follow src/geometry.ts and src/render.ts) ----------

  function el(tag, attrs, parent) {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v);
    if (parent) parent.appendChild(e);
    return e;
  }

  function roundRect(x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    return `M${f(x + r)} ${f(y)} H${f(x + w - r)} A${f(r)} ${f(r)} 0 0 1 ${f(x + w)} ${f(y + r)} V${f(y + h - r)} A${f(r)} ${f(r)} 0 0 1 ${f(x + w - r)} ${f(y + h)} H${f(x + r)} A${f(r)} ${f(r)} 0 0 1 ${f(x)} ${f(y + h - r)} V${f(y + r)} A${f(r)} ${f(r)} 0 0 1 ${f(x + r)} ${f(y)} Z`;
  }

  /** Height of half the ellipse at each end of a cylinder. */
  const cap = (n) => Math.min(n.h * 0.16, n.w * 0.16, 16);

  function shapePath(n) {
    const { x, y, w, h } = n;
    if (n.kind === "diamond") return `M${f(x + w / 2)} ${f(y)} L${f(x + w)} ${f(y + h / 2)} L${f(x + w / 2)} ${f(y + h)} L${f(x)} ${f(y + h / 2)} Z`;
    if (n.kind === "ellipse") return `M${f(x)} ${f(y + h / 2)} A${f(w / 2)} ${f(h / 2)} 0 1 0 ${f(x + w)} ${f(y + h / 2)} A${f(w / 2)} ${f(h / 2)} 0 1 0 ${f(x)} ${f(y + h / 2)} Z`;
    if (n.kind === "pill") return roundRect(x, y, w, h, h / 2);
    const s = Math.min(h * 0.35, w * 0.25);
    if (n.kind === "hexagon") return `M${f(x + s)} ${f(y)} H${f(x + w - s)} L${f(x + w)} ${f(y + h / 2)} L${f(x + w - s)} ${f(y + h)} H${f(x + s)} L${f(x)} ${f(y + h / 2)} Z`;
    if (n.kind === "parallelogram") return `M${f(x + s)} ${f(y)} H${f(x + w)} L${f(x + w - s)} ${f(y + h)} H${f(x)} Z`;
    if (n.kind === "cylinder") {
      const r = cap(n), arc = `A${f(w / 2)} ${f(r)} 0 0 1`;
      return `M${f(x)} ${f(y + r)} ${arc} ${f(x + w)} ${f(y + r)} V${f(y + h - r)} ${arc} ${f(x)} ${f(y + h - r)} Z M${f(x + w)} ${f(y + r)} ${arc} ${f(x)} ${f(y + r)}`;
    }
    return roundRect(x, y, w, h, Math.min(12, h / 2, w / 2));
  }

  function anchor(n, side) {
    if (side === "top") return { x: n.x + n.w / 2, y: n.y };
    if (side === "bottom") return { x: n.x + n.w / 2, y: n.y + n.h };
    if (side === "left") return { x: n.x, y: n.y + n.h / 2 };
    return { x: n.x + n.w, y: n.y + n.h / 2 };
  }

  const DIR = { top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };
  const horizontal = (s) => s === "left" || s === "right";

  /** Polyline through pts with rounded corners. */
  function rounded(pts, R) {
    const p = pts.filter((q, i) => i === 0 || Math.hypot(q.x - pts[i - 1].x, q.y - pts[i - 1].y) > 0.5);
    let d = `M${f(p[0].x)} ${f(p[0].y)}`;
    for (let i = 1; i < p.length - 1; i++) {
      const a = p[i - 1], c = p[i], b = p[i + 1];
      const l1 = Math.hypot(c.x - a.x, c.y - a.y), l2 = Math.hypot(b.x - c.x, b.y - c.y);
      const r = Math.min(R, l1 / 2, l2 / 2);
      if (r < 0.5) { d += ` L${f(c.x)} ${f(c.y)}`; continue; }
      const s = { x: c.x + ((a.x - c.x) / l1) * r, y: c.y + ((a.y - c.y) / l1) * r };
      const e = { x: c.x + ((b.x - c.x) / l2) * r, y: c.y + ((b.y - c.y) / l2) * r };
      d += ` L${f(s.x)} ${f(s.y)} Q${f(c.x)} ${f(c.y)} ${f(e.x)} ${f(e.y)}`;
    }
    const last = p[p.length - 1];
    return d + ` L${f(last.x)} ${f(last.y)}`;
  }

  /** Elbow connector from side sa of a to side sb of b. */
  function elbow(a, sa, b, sb) {
    const p1 = anchor(a, sa), p2 = anchor(b, sb);
    let pts;
    if (horizontal(sa) && horizontal(sb)) {
      const mx = (p1.x + p2.x) / 2;
      pts = [p1, { x: mx, y: p1.y }, { x: mx, y: p2.y }, p2];
    } else if (!horizontal(sa) && !horizontal(sb)) {
      const my = (p1.y + p2.y) / 2;
      pts = [p1, { x: p1.x, y: my }, { x: p2.x, y: my }, p2];
    } else if (!horizontal(sa)) {
      pts = [p1, { x: p1.x, y: p2.y }, p2];
    } else {
      pts = [p1, { x: p2.x, y: p1.y }, p2];
    }
    return rounded(pts, 10);
  }

  /** The sides that face each other, as the app picks them. */
  function facing(a, b) {
    const hgap = Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w));
    const vgap = Math.max(b.y - (a.y + a.h), a.y - (b.y + b.h));
    if (hgap >= vgap) return b.x > a.x ? ["right", "left"] : ["left", "right"];
    return b.y > a.y ? ["bottom", "top"] : ["top", "bottom"];
  }

  function setup(svg, id) {
    const defs = el("defs", {}, svg);
    const filter = el("filter", { id: `${id}-sh`, x: "-20%", y: "-20%", width: "140%", height: "160%" }, defs);
    el("feDropShadow", { dx: "0", dy: "1.5", stdDeviation: "2", style: "flood-color:#141821;flood-opacity:var(--shape-shadow)" }, filter);
    const marker = el("marker", { id: `${id}-ar`, viewBox: "0 0 12 12", refX: "10.5", refY: "6", markerWidth: "12", markerHeight: "12", markerUnits: "userSpaceOnUse", orient: "auto-start-reverse" }, defs);
    el("path", { d: "M1.5 1.5 L10.5 6 L1.5 10.5 Q3.2 6 1.5 1.5 Z", style: "fill:var(--edge);stroke:var(--edge)", "stroke-width": "1", "stroke-linejoin": "round" }, marker);
    return { id, edges: el("g", {}, svg), nodes: el("g", {}, svg), over: el("g", {}, svg) };
  }

  function setText(t, n, lines) {
    t.textContent = "";
    const cx = n.x + n.w / 2, cy = n.y + n.h / 2 + (n.kind === "cylinder" ? cap(n) : 0);
    lines.forEach((line, i) => {
      const s = el("tspan", { x: f(cx), y: f(cy + (i - (lines.length - 1) / 2) * LINE), "dominant-baseline": "central" }, t);
      s.textContent = line;
    });
  }

  function drawNode(s, n) {
    const g = el("g", {}, s.nodes);
    const body = el("path", { "stroke-width": "1.5", "stroke-linejoin": "round", filter: `url(#${s.id}-sh)` }, g);
    const text = el("text", { "text-anchor": "middle", class: "node-text" }, g);
    const api = {
      n, g, body, text, lines: n.lines,
      paint() {
        body.setAttribute("d", shapePath(n));
        body.setAttribute("style", `fill:var(--${n.color}-f);stroke:var(--${n.color}-s)`);
        text.setAttribute("style", `fill:var(--${n.color}-t)`);
        setText(text, n, api.lines);
      },
      textEnd() {
        const len = api.lines.join("").length ? text.getComputedTextLength() : 0;
        return { x: n.x + n.w / 2 + len / 2 + 2, y: n.y + n.h / 2 };
      },
    };
    api.paint();
    return api;
  }

  function drawEdge(s, d, label) {
    const g = el("g", {}, s.edges);
    const path = el("path", { class: "edge-path", d, "marker-end": `url(#${s.id}-ar)` }, g);
    if (label) {
      el("rect", { class: "label-bg", x: f(label.x - 16), y: f(label.y - 11), width: "32", height: "22", rx: "6" }, g);
      const t = el("text", { class: "edge-label", x: f(label.x), y: f(label.y), "text-anchor": "middle", "dominant-baseline": "central" }, g);
      t.textContent = label.text;
    }
    return { g, path };
  }

  function selection(s, n, handles, hot) {
    s.over.textContent = "";
    if (!n) return;
    const pad = 5;
    el("rect", { x: f(n.x - pad), y: f(n.y - pad), width: f(n.w + pad * 2), height: f(n.h + pad * 2), rx: "14", fill: "none", style: "stroke:var(--accent)", "stroke-width": "1.5" }, s.over);
    if (!handles) {
      for (const [cx, cy] of [[n.x - pad, n.y - pad], [n.x + n.w + pad, n.y - pad], [n.x - pad, n.y + n.h + pad], [n.x + n.w + pad, n.y + n.h + pad]]) {
        el("rect", { x: f(cx - 4.5), y: f(cy - 4.5), width: "9", height: "9", rx: "1.5", fill: "#fff", style: "stroke:var(--accent)", "stroke-width": "1.5" }, s.over);
      }
      return;
    }
    for (const side of ["top", "right", "bottom", "left"]) {
      const a = anchor(n, side);
      const cx = a.x + DIR[side].x * HANDLE_OFF, cy = a.y + DIR[side].y * HANDLE_OFF;
      const r = side === hot ? 11 : 9, arm = side === hot ? 5 : 4;
      el("circle", { cx: f(cx), cy: f(cy), r: f(r), style: "fill:var(--accent)" }, s.over);
      el("path", { d: `M${f(cx - arm)} ${f(cy)} H${f(cx + arm)} M${f(cx)} ${f(cy - arm)} V${f(cy + arm)}`, stroke: "#fff", "stroke-width": "1.75", "stroke-linecap": "round" }, s.over);
    }
  }

  function caret(s, node) {
    const p = node.textEnd();
    el("rect", { class: "caret", x: f(p.x), y: f(p.y - 10), width: "1.5", height: "20" }, s.over);
  }

  function show(g, on) {
    g.style.opacity = on ? "1" : "0";
  }

  function tween(ms, fn) {
    if (REDUCED) return fn(1);
    const t0 = performance.now();
    const ease = (t) => 1 - Math.pow(1 - t, 3);
    const frame = (now) => {
      const t = Math.min(1, (now - t0) / ms);
      fn(ease(t));
      if (t < 1) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  // ---------- Hero: the "Customer returns" flowchart from the README screenshots ----------

  function heroScene() {
    const svg = $("hero-canvas");
    const s = setup(svg, "hero");
    const N = {
      start: { kind: "pill", x: 0, y: 172, w: 168, h: 56, color: "sky", lines: ["New return"] },
      check: { kind: "rect", x: 224, y: 164, w: 168, h: 72, color: "paper", lines: ["Check the order"] },
      days: { kind: "diamond", x: 448, y: 148, w: 148, h: 104, color: "amber", lines: ["Within 30", "days?"] },
      refund: { kind: "rect", x: 652, y: 40, w: 168, h: 72, color: "mint", lines: ["Issue refund"] },
      credit: { kind: "rect", x: 652, y: 288, w: 168, h: 72, color: "lilac", lines: ["Offer store credit"] },
      done: { kind: "pill", x: 876, y: 172, w: 168, h: 56, color: "ink", lines: ["Return closed"] },
    };
    drawEdge(s, elbow(N.start, "right", N.check, "left"));
    drawEdge(s, elbow(N.check, "right", N.days, "left"));
    drawEdge(s, elbow(N.days, "top", N.refund, "left"), { x: 572, y: 76, text: "Yes" });
    drawEdge(s, elbow(N.days, "bottom", N.credit, "left"), { x: 572, y: 324, text: "No" });
    const e5 = drawEdge(s, elbow(N.refund, "right", N.done, "top"));
    const e6 = drawEdge(s, elbow(N.credit, "right", N.done, "bottom"));
    for (const k of ["start", "check", "days", "refund", "credit"]) drawNode(s, N[k]);
    const done = drawNode(s, N.done);
    for (const g of [e5.g, e6.g, done.g]) g.classList.add("fade");

    // Crop the view on small screens, so shape text never drops below 11 px.
    const views = [
      [matchMedia("(max-width: 640px)"), "600 29 456 342"],
      [matchMedia("(max-width: 960px)"), "300 10 760 380"],
    ];
    const fit = () => svg.setAttribute("viewBox", (views.find(([m]) => m.matches) || [null, "-90 -106 1224 612"])[1]);
    views.forEach(([m]) => m.addEventListener("change", fit));
    fit();

    const typed = (lines) => { done.lines = lines; done.paint(); };
    const finished = () => { show(e5.g, true); show(e6.g, true); show(done.g, true); typed(["Return closed"]); selection(s, null); };
    if (REDUCED) return { still: finished };

    show(e5.g, false); show(e6.g, false); show(done.g, false); typed([]);
    return {
      step(t) {
        switch (t % 16) {
          case 0: typed([]); selection(s, null); break;
          case 2: selection(s, N.refund, true); break;
          case 3: selection(s, N.refund, true, "right"); break;
          case 4: show(done.g, true); show(e5.g, true); selection(s, N.done); caret(s, done); break;
          case 5: typed(["Return"]); selection(s, N.done); caret(s, done); break;
          case 6: typed(["Return closed"]); selection(s, N.done); caret(s, done); break;
          case 7: selection(s, null); break;
          case 9: selection(s, N.credit, true, "right"); break;
          case 10: show(e6.g, true); selection(s, null); break;
          case 15: show(done.g, false); show(e5.g, false); show(e6.g, false); break;
        }
      },
    };
  }

  // ---------- Feature: one click adds the next step, drag a + to connect ----------

  function connectScene() {
    const s = setup($("demo-connect"), "dc");
    const A = { kind: "rect", x: 32, y: 40, w: 140, h: 64, color: "paper", lines: ["Order received"] };
    const B = { kind: "rect", x: 268, y: 40, w: 140, h: 64, color: "sky", lines: ["Pack the item"] };
    const C = { kind: "rect", x: 268, y: 152, w: 140, h: 64, color: "coral", lines: ["Print label"] };
    const eAB = drawEdge(s, elbow(A, "right", B, "left"));
    const eAC = drawEdge(s, elbow(A, "bottom", C, "left"));
    const rubber = el("path", { fill: "none", style: "stroke:var(--accent)", "stroke-width": "1.75", "stroke-dasharray": "5 4", "stroke-linecap": "round" }, s.edges);
    drawNode(s, A);
    const nb = drawNode(s, B);
    drawNode(s, C);
    for (const g of [eAB.g, eAC.g, nb.g]) g.classList.add("fade");
    const typed = (lines) => { nb.lines = lines; nb.paint(); };
    if (REDUCED) return { still() {} };

    show(eAB.g, false); show(eAC.g, false); show(nb.g, false); typed([]);
    return {
      step(t) {
        switch (t % 14) {
          case 0: typed([]); selection(s, null); rubber.setAttribute("d", ""); break;
          case 1: selection(s, A, true); break;
          case 2: selection(s, A, true, "right"); break;
          case 3: show(nb.g, true); show(eAB.g, true); selection(s, B); caret(s, nb); break;
          case 4: typed(["Pack the"]); selection(s, B); caret(s, nb); break;
          case 5: typed(["Pack the item"]); selection(s, B); caret(s, nb); break;
          case 6: selection(s, null); break;
          case 7: selection(s, A, true, "bottom"); break;
          case 8: {
            const from = { x: A.x + A.w / 2, y: A.y + A.h + HANDLE_OFF };
            const to = anchor(C, "left");
            tween(700, (k) => rubber.setAttribute("d", `M${f(from.x)} ${f(from.y)} L${f(from.x + (to.x - from.x) * k)} ${f(from.y + (to.y - from.y) * k)}`));
            break;
          }
          case 9: rubber.setAttribute("d", ""); show(eAC.g, true); selection(s, null); break;
          case 13: show(nb.g, false); show(eAB.g, false); show(eAC.g, false); break;
        }
      },
    };
  }

  // ---------- Feature: connectors follow a moving shape ----------

  function routeScene() {
    const s = setup($("demo-route"), "dr");
    const A = { kind: "pill", x: 40, y: 96, w: 128, h: 56, color: "sky", lines: ["Draft"] };
    const B = { kind: "rect", x: 280, y: 92, w: 128, h: 64, color: "paper", lines: ["Review"] };
    const edge = drawEdge(s, "");
    drawNode(s, A);
    const nb = drawNode(s, B);
    const spots = [{ x: 280, y: 92 }, { x: 292, y: 168 }, { x: 236, y: 12 }, { x: 52, y: 176 }];
    const draw = () => {
      const [sa, sb] = facing(A, B);
      edge.path.setAttribute("d", elbow(A, sa, B, sb));
      nb.paint();
    };
    draw();
    if (REDUCED) return { still() {} };
    let i = 0;
    return {
      step(t) {
        if (t % 3 === 1) selection(s, B);
        if (t % 3 !== 2) return;
        i = (i + 1) % spots.length;
        const from = { x: B.x, y: B.y }, to = spots[i];
        tween(700, (k) => {
          B.x = from.x + (to.x - from.x) * k;
          B.y = from.y + (to.y - from.y) * k;
          draw();
          selection(s, B);
          if (k === 1) setTimeout(() => selection(s, null), 500);
        });
      },
    };
  }

  // ---------- Feature: alignment guide and snap ----------

  function snapScene() {
    const svg = $("demo-snap");
    const s = setup(svg, "ds");
    const A = { kind: "rect", x: 32, y: 92, w: 144, h: 64, color: "mint", lines: ["Ship order"] };
    const B = { kind: "rect", x: 264, y: 24, w: 144, h: 64, color: "paper", lines: ["Email customer"] };
    const guide = el("path", { d: "M20 124 H420", style: "stroke:var(--accent)", "stroke-width": "1", "stroke-dasharray": "4 3" }, s.edges);
    guide.classList.add("fade");
    drawNode(s, A);
    const nb = drawNode(s, B);
    const moveTo = (y, ms, then) => {
      const from = B.y;
      tween(ms, (k) => {
        B.y = from + (y - from) * k;
        nb.paint();
        selection(s, B);
        if (k === 1 && then) then();
      });
    };
    if (REDUCED) {
      B.y = 92;
      nb.paint();
      return { still() {} };
    }
    show(guide, false);
    return {
      step(t) {
        switch (t % 8) {
          case 1: moveTo(70, 800); break;
          case 2: moveTo(86, 500, () => { B.y = 92; nb.paint(); selection(s, B); show(guide, true); }); break;
          case 5: show(guide, false); selection(s, null); break;
          case 7: moveTo(24, 700, () => selection(s, null)); break;
        }
      },
    };
  }

  // ---------- Feature: colours and shapes from the bar above a selected shape ----------

  function styleScene() {
    const s = setup($("demo-style"), "dy");
    const COLORS = ["paper", "coral", "amber", "mint", "sky", "lilac", "rose", "ink"];
    // Each shape the demo shows, with its icon in the bar.
    const ICONS = {
      rect: `<rect x="3" y="6" width="18" height="12" rx="3"/>`,
      hexagon: `<path d="M7 5 H17 L21.5 12 L17 19 H7 L2.5 12 Z"/>`,
      cylinder: `<path d="M5 6.5 A7 3 0 0 1 19 6.5 V17.5 A7 3 0 0 1 5 17.5 Z M19 6.5 A7 3 0 0 1 5 6.5"/>`,
      diamond: `<path d="M12 3 L21 12 L12 21 L3 12 Z"/>`,
      parallelogram: `<path d="M7.5 6 H22 L16.5 18 H2 Z"/>`,
      pill: `<rect x="2" y="7" width="20" height="10" rx="5"/>`,
    };
    const KINDS = Object.keys(ICONS);
    const N = { kind: "rect", x: 132, y: 132, w: 176, h: 84, color: "paper", lines: ["Approve refund"] };
    const node = drawNode(s, N);

    const bar = el("g", {}, s.over);
    el("rect", { x: "34", y: "28", width: "372", height: "48", rx: "12", style: "fill:var(--panel);stroke:var(--line)" }, bar);
    const ring = el("circle", { r: "12.5", cy: "52", fill: "none", style: "stroke:var(--accent)", "stroke-width": "1.75" }, bar);
    COLORS.forEach((c, i) => el("circle", { cx: f(58 + i * 26), cy: "52", r: "8.5", style: `fill:var(--${c}-f);stroke:var(--${c}-s)`, "stroke-width": "1.5" }, bar));
    el("rect", { x: "256", y: "40", width: "1", height: "24", style: "fill:var(--line)" }, bar);
    // Shape, Fill and Border, each with a small arrow for its menu.
    const button = (x, body) => {
      const g = el("g", { transform: `translate(${x} 42) scale(${20 / 24})`, fill: "none", "stroke-width": "1.9", "stroke-linecap": "round", "stroke-linejoin": "round", style: "stroke:var(--text)" }, bar);
      g.innerHTML = body;
      el("path", { d: `M${x + 25} 51 l3 3 l3 -3`, fill: "none", "stroke-width": "1.4", "stroke-linecap": "round", "stroke-linejoin": "round", style: "stroke:var(--muted)" }, bar);
      return g;
    };
    const kindIcon = button(267, ICONS.rect);
    el("rect", { x: "307", y: "40", width: "1", height: "24", style: "fill:var(--line)" }, bar);
    button(317, `<rect x="4" y="4" width="16" height="16" rx="3.5" style="fill:var(--text);fill-opacity:0.3"/>`);
    button(361, `<path d="M4 12 H20"/>`);
    const outline = el("g", {}, s.over);

    let color = 0, kind = 0;
    const paint = () => {
      N.color = COLORS[color];
      N.kind = KINDS[kind];
      node.lines = N.kind === "diamond" ? ["Approve", "refund"] : ["Approve refund"];
      node.paint();
      ring.setAttribute("cx", f(58 + color * 26));
      kindIcon.innerHTML = ICONS[N.kind];
      outline.textContent = "";
      const pad = 5;
      el("rect", { x: f(N.x - pad), y: f(N.y - pad), width: f(N.w + pad * 2), height: f(N.h + pad * 2), rx: "14", fill: "none", style: "stroke:var(--accent)", "stroke-width": "1.5" }, outline);
    };
    paint();
    if (REDUCED) return { still() {} };
    return {
      step() {
        color = (color + 1) % COLORS.length;
        if (color % 2 === 0) kind = (kind + 1) % KINDS.length;
        paint();
      },
    };
  }

  // ---------- Run ----------

  const scenes = [heroScene(), connectScene(), routeScene(), snapScene(), styleScene()];
  if (REDUCED) {
    scenes.forEach((s) => s.still && s.still());
  } else {
    let tick = 0;
    setInterval(() => {
      if (document.hidden) return;
      tick++;
      scenes.forEach((s) => s.step && s.step(tick));
    }, 1000);
  }

  // ---------- Downloads ----------

  const REPO = "TariqMK/Novara";
  const ASSET = { windows: /windows-x64\.exe$/i, macos: /macos-arm64\.zip$/i, linux: /linux-x64\.tar\.gz$/i };
  const OS_NAME = { windows: "Windows", macos: "macOS", linux: "Linux" };

  function detectOS() {
    const platform = ((navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || "").toLowerCase();
    const ua = navigator.userAgent.toLowerCase();
    if (/android|iphone|ipad|ipod/.test(ua)) return null; // Phones and tablets get no direct download.
    if (platform.includes("win")) return "windows";
    if (platform.includes("mac")) return "macos";
    if (platform.includes("linux")) return "linux";
    return null;
  }

  async function wireDownloads() {
    const os = detectOS();
    const hero = $("hero-download");
    if (os) {
      hero.textContent = `Download for ${OS_NAME[os]}`;
      const card = document.querySelector(`.platform[data-os="${os}"]`);
      if (card) card.classList.add("detected");
    }
    try {
      const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: "application/vnd.github+json" } });
      if (!res.ok) return;
      const rel = await res.json();
      for (const [key, pattern] of Object.entries(ASSET)) {
        const asset = (rel.assets || []).find((a) => pattern.test(a.name));
        if (!asset) continue;
        const card = document.querySelector(`.platform[data-os="${key}"]`);
        card.querySelector(".get").href = asset.browser_download_url;
        card.querySelector(".size").textContent = `${card.querySelector(".size").textContent} · ${(asset.size / 1048576).toFixed(0)} MB`;
        if (key === os) hero.href = asset.browser_download_url;
      }
      const date = new Date(rel.published_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
      $("dl-version").textContent = `${rel.tag_name} · released ${date}`;
      $("hero-meta").textContent = `${rel.tag_name} · Free · Windows, macOS, Linux · Offline · No tracking`;
      $("pv-version").textContent = rel.tag_name;
    } catch {
      // Offline, rate-limited (60 requests an hour) or no release yet: change nothing.
    }
  }

  wireDownloads();
})();
