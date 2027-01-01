// 現場工具：放樣座標、澆置方量、里程查詢、鋼筋表、構件 QR 貼紙入口
// 資料：data/align.json（tools/build_align.py，簽名版線形）、data/rebar_tables.json（tools/rebar/gen_tables.py，圖面鋼筋表）、data/RB_*.json
const { t, tc } = window;
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (v, d = 3) => Number(v).toLocaleString('zh-TW', { minimumFractionDigits: d, maximumFractionDigits: d });
const load = (k, d) => { try { return localStorage.getItem('w3d.site.' + k) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem('w3d.site.' + k, v); } catch { } };
const tcx = s => `<span title="${esc(s)}">${esc(tc(String(s ?? '')))}</span>`;

// ---------------- 網格計算（純函式，座標：x 東、y 高程、z 南，公尺） ----------------
// 高程 h 以下的體積：把每個三角形裁到 h 以下，累加「三角形到平面 y=h」的有號柱體；封閉網格不用另外算切面
export function volBelow(pos, idx, i0, i1, h) {
  let V = 0; const Q = new Float64Array(15);
  for (let i = i0; i < i1; i += 3) {
    let n = 0;
    for (let j = 0; j < 3; j++) {
      const a = idx[i + j] * 3, b = idx[i + (j + 1) % 3] * 3, ay = pos[a + 1], by = pos[b + 1];
      if (ay <= h) { Q[n * 3] = pos[a]; Q[n * 3 + 1] = ay; Q[n * 3 + 2] = pos[a + 2]; n++; }
      if ((ay < h && by > h) || (ay > h && by < h)) { const s = (h - ay) / (by - ay); Q[n * 3] = pos[a] + (pos[b] - pos[a]) * s; Q[n * 3 + 1] = h; Q[n * 3 + 2] = pos[a + 2] + (pos[b + 2] - pos[a + 2]) * s; n++; }
    }
    for (let j = 1; j + 1 < n; j++) {
      const p = j * 3, q = p + 3, A = (Q[p] - Q[0]) * (Q[q + 2] - Q[2]) - (Q[q] - Q[0]) * (Q[p + 2] - Q[2]);
      V += A / 2 * (h - (Q[1] + Q[p + 1] + Q[q + 1]) / 3);
    }
  }
  return Math.abs(V);
}
// 高程 h 的水平斷面 → [{pts:[[x,z]…], hole}]，已去掉共線點
export function sectionLoops(pos, idx, i0, i1, h) {
  const K = new Map(), P = [], adj = [], G = 0.003; // 3 mm 內視為同一點
  const id = (x, z) => {
    const a = Math.floor(x / G), b = Math.floor(z / G);
    for (let i = a - 1; i <= a + 1; i++) for (let j = b - 1; j <= b + 1; j++) for (const n of K.get(i + ',' + j) || []) if (Math.hypot(P[n][0] - x, P[n][1] - z) < G) return n;
    const n = P.length, k = a + ',' + b; P.push([x, z]); adj.push(new Map()); K.has(k) ? K.get(k).push(n) : K.set(k, [n]); return n;
  };
  for (let i = i0; i < i1; i += 3) {
    const c = [];
    for (let j = 0; j < 3; j++) {
      const a = idx[i + j] * 3, b = idx[i + (j + 1) % 3] * 3, ay = pos[a + 1] - h, by = pos[b + 1] - h;
      if ((ay < 0) !== (by < 0)) { const s = ay / (ay - by); c.push(id(pos[a] + (pos[b] - pos[a]) * s, pos[a + 2] + (pos[b + 2] - pos[a + 2]) * s)); }
    }
    if (c.length === 2 && c[0] !== c[1]) { if (adj[c[0]].delete(c[1])) adj[c[1]].delete(c[0]); else { adj[c[0]].set(c[1], 1); adj[c[1]].set(c[0], 1); } } // 重疊兩次的邊（內部貼合面）互相抵消
  }
  const out = [], emit = L => { if (L.length < 3) return; const pts = simplify(L.map(i => P[i]), 0.004); if (pts.length >= 3 && Math.abs(area(pts)) > 0.02) out.push({ pts }); };
  for (let s = 0; s < P.length; s++) while (adj[s].size) { // 沿邊走，走回路徑上的點就切下一圈
    const L = [s], at = new Map([[s, 0]]);
    for (let v = s; ;) {
      const w = adj[v].keys().next().value; if (w === undefined) break; adj[v].delete(w); adj[w].delete(v);
      if (at.has(w)) { const k = at.get(w); emit(L.slice(k)); for (const x of L.splice(k + 1)) at.delete(x); } else { at.set(w, L.length); L.push(w); }
      v = w;
    }
  }
  out.forEach(l => l.hole = (() => { const A = Math.abs(area(l.pts)), q = within(l.pts); return out.filter(o => o !== l && Math.abs(area(o.pts)) > A && inside(q, o.pts)).length % 2 === 1; })());
  return out;
}
const area = p => { let a = 0; for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += p[j][0] * p[i][1] - p[i][0] * p[j][1]; return a / 2; };
const inside = (q, p) => { let r = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][1] > q[1]) !== (p[j][1] > q[1]) && q[0] < (p[j][0] - p[i][0]) * (q[1] - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) r = !r; return r; };
const within = p => { // 圈內的一個點（最長邊中點往內 5 mm）
  let k = 0, m = 0; p.forEach((a, i) => { const b = p[(i + 1) % p.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l > m) { m = l; k = i; } });
  const a = p[k], b = p[(k + 1) % p.length], g = (area(p) > 0 ? .005 : -.005) / m; return [(a[0] + b[0]) / 2 - (b[1] - a[1]) * g, (a[1] + b[1]) / 2 + (b[0] - a[0]) * g];
};
function simplify(p, tol) { // 反覆拿掉離兩側連線不到 tol 的點
  for (let ch = true; ch && p.length > 3;) {
    ch = false;
    for (let i = 0; i < p.length && p.length > 3; i++) {
      const a = p[(i + p.length - 1) % p.length], b = p[(i + 1) % p.length], v = p[i], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz);
      if ((l < 1e-6 ? 0 : Math.abs((v[0] - a[0]) * dz - (v[1] - a[1]) * dx) / l) < tol) { p.splice(i, 1); i--; ch = true; }
    }
  }
  return p;
}
function hull(p) {
  const s = [...p].sort((a, b) => a[0] - b[0] || a[1] - b[1]), cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]), H = [];
  for (const q of [s, [...s].reverse()]) { const n0 = H.length; for (const x of q) { while (H.length >= n0 + 2 && cr(H.at(-2), H.at(-1), x) <= 1e-9) H.pop(); H.push(x); } H.pop(); }
  return H;
}
// 斷面 → 中心與角點。圓（井基、基樁）給圓心和 8 個方位點；其他給外形角點
export function describe(pts, all) {
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (const [x, z] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  const c = [(x0 + x1) / 2, (z0 + z1) / 2], R = pts.map(p => Math.hypot(p[0] - c[0], p[1] - c[1])), r = Math.max(...R);
  if (pts.length >= 12 && Math.min(...R) > r * 0.985) return { circle: r, c, pts: [0, 1, 2, 3, 4, 5, 6, 7].map(i => [c[0] + r * Math.sin(i * Math.PI / 4), c[1] - r * Math.cos(i * Math.PI / 4)]) };
  const H = hull(pts); let best = null; // 最小外接矩形 → 中心、長向
  for (let i = 0; i < H.length; i++) {
    const a = H[i], b = H[(i + 1) % H.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l < 1e-6) continue;
    const u = [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; let s0 = 1e9, s1 = -1e9, t0 = 1e9, t1 = -1e9;
    for (const p of H) { const s = p[0] * u[0] + p[1] * u[1], q = -p[0] * u[1] + p[1] * u[0]; s0 = Math.min(s0, s); s1 = Math.max(s1, s); t0 = Math.min(t0, q); t1 = Math.max(t1, q); }
    const A = (s1 - s0) * (t1 - t0); if (!best || A < best.A) best = { A, u, L: s1 - s0, W: t1 - t0, c: [(s0 + s1) / 2 * u[0] - (t0 + t1) / 2 * u[1], (s0 + s1) / 2 * u[1] + (t0 + t1) / 2 * u[0]] };
  }
  let q = all ? pts.slice() : simplify(H.slice(), 0.02);
  if (area(q) < 0) q.reverse(); // x 東、z 南：正面積 = 由上往下看順時針
  let k = 0; q.forEach((p, i) => { if (p[1] - p[0] < q[k][1] - q[k][0]) k = i; }); // 從最東北的角開始
  let u = best.L >= best.W ? best.u : [-best.u[1], best.u[0]]; const az = (Math.atan2(u[0], -u[1]) * 180 / Math.PI + 360) % 180;
  return { c: best.c, L: Math.max(best.L, best.W), W: Math.min(best.L, best.W), az, pts: [...q.slice(k), ...q.slice(0, k)] };
}

// ---------------- 線形 ----------------
export function makeAlign(D) {
  const seg = s => D.segs.find(g => s <= g[6]) || D.segs.at(-1);
  const inG = (g, L) => { // 從段起點走 L：曲率線性變化，辛普森積分
    const T = g[6] - g[0], th = u => g[3] * Math.PI / 180 + g[4] * u + (g[5] - g[4]) * u * u / 2 / T, n = Math.max(2, Math.ceil(Math.abs(L) / 5) * 2), d = L / n; let E = 0, N = 0;
    for (let i = 0; i <= n; i++) { const w = i === 0 || i === n ? 1 : i % 2 ? 4 : 2, a = th(i * d); E += w * Math.sin(a); N += w * Math.cos(a); }
    return { E: g[1] + E * d / 3, N: g[2] + N * d / 3, az: ((th(L) * 180 / Math.PI) % 360 + 360) % 360 };
  };
  const s0 = D.segs[0][0], s1 = D.segs.at(-1)[6];
  const at = s => { const g = seg(s); return { sta: s, ...inG(g, s - g[0]), H: elev(s) }; };
  function elev(s) {
    const P = D.pvi, G = i => (P[i + 1][1] - P[i][1]) / (P[i + 1][0] - P[i][0]); let i = 0; while (i < P.length - 2 && s >= P[i + 1][0]) i++;
    for (let j = 1; j < P.length - 1; j++) { const L = P[j][2], u = s - P[j][0] + L / 2; if (u > 0 && u < L) return P[j][1] - G(j - 1) * L / 2 + G(j - 1) * u + (G(j) - G(j - 1)) * u * u / 2 / L; }
    return P[i][1] + G(i) * (s - P[i][0]);
  }
  const C = []; for (let s = s0; s < s1; s += 5) C.push(at(s)); C.push(at(s1));
  // 附近的里程（迴旋橋上下層會有兩個）：偏距右側為正
  function near(E, N, max = 60) {
    const d = C.map(c => Math.hypot(c.E - E, c.N - N)), out = [];
    for (let i = 0; i < C.length; i++) {
      if (d[i] > max + 5 || d[i] > (d[i - 1] ?? 1e9) || d[i] >= (d[i + 1] ?? 1e9)) continue;
      let c = C[i]; for (let k = 0; k < 6; k++) { const a = c.az * Math.PI / 180, f = (E - c.E) * Math.sin(a) + (N - c.N) * Math.cos(a); c = at(Math.min(s1, Math.max(s0, c.sta + f))); if (Math.abs(f) < 1e-4) break; }
      const a = c.az * Math.PI / 180, off = (E - c.E) * Math.cos(a) - (N - c.N) * Math.sin(a), dist = Math.hypot(E - c.E, N - c.N); if (dist <= max) out.push({ ...c, off, dist });
    }
    return out.sort((a, b) => a.dist - b.dist);
  }
  return { at, near, s0, s1 };
}
export const staTxt = (s, d = 1) => { const v = +s.toFixed(d), k = Math.floor(v / 1000); return `${k}+${(v - k * 1000).toFixed(d).padStart(d ? 4 + d : 3, '0')}`; };
export function parseSta(q) { // 7+035、7K+035.6、7k035、7035.6
  q = q.normalize('NFKC').trim().toUpperCase().replace(/^STA\.?\s*/, ''); let m = q.match(/^(\d{1,2})\s*(?:K\s*\+?|\+)\s*(\d{1,3}(?:\.\d+)?)$/); if (m) return +m[1] * 1000 + +m[2];
  m = q.match(/^\d{4}(\.\d+)?$/); return m ? +q : NaN;
}

const CIRC = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳';
const plain = s => String(s).replace(/[①-⑳]/g, c => CIRC.indexOf(c) + 1).replace(/\s/g, '');
const NO = { 10: 3, 13: 4, 16: 5, 19: 6, 22: 7, 25: 8, 29: 9, 32: 10, 36: 11, 39: 12, 43: 14 };
const phi = s => String(s ?? '').replace(/ψ/g, 'φ');

export function initSite(C) {
  const { THREE, S, toEN, fromEN, elBox, frame, select, toast, isRB, addLabel, overlay, applyState, EMBED } = C;
  let AL = null, tabs = null; const RBJ = {};
  const alReady = fetch('data/align.json').then(r => r.ok ? r.json() : null).then(j => { if (j) AL = makeAlign(j); }).catch(() => { });

  // ---------------- 3D 標示（角點、澆置面） ----------------
  let marks = [];
  function clearMarks() { for (const m of marks) { if (m.obj) { overlay.remove(m.obj); m.obj.geometry.dispose(); m.obj.material.dispose(); } m.lbl?.remove(); } marks = []; }
  function dot(p, txt, main) {
    const obj = new THREE.Points(new THREE.BufferGeometry().setFromPoints([p]), new THREE.PointsMaterial({ color: main ? 0xf43f5e : 0xfacc15, size: main ? 10 : 8, sizeAttenuation: false, depthTest: false })); obj.renderOrder = 10; overlay.add(obj);
    const lbl = addLabel('site'); lbl.textContent = txt; marks.push({ obj, lbl, p });
  }
  function ring(pts, y, color) {
    const obj = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts.map(q => new THREE.Vector3(q[0], y, q[1]))), new THREE.LineBasicMaterial({ color, depthTest: false })); obj.renderOrder = 9; overlay.add(obj); marks.push({ obj });
  }

  // ---------------- 視窗（用資訊視窗，左上角可返回） ----------------
  const nameOf = (cat, e) => /井式基礎/.test(e.f) ? `井式基礎 ${e.t}` : /^P\d+$/.test(e.t) ? `橋墩 ${e.t}` : /^A\d$/.test(e.t) ? `橋台 ${e.t}` : [e.f, e.t].filter(Boolean).join(' ');
  const code = (cat, e) => { const s = (/^(P\d+|A\d)/.test(e.t) ? e.t : 'ID' + e.id).replace(/左/g, 'L').replace(/右/g, 'R').replace(/[^A-Za-z0-9]/g, ''); return (/井式基礎/.test(e.f) ? 'W' : '') + s; };
  let cur = null, iso = false;
  const DIR = new THREE.Vector3(-0.55, 0.45, 0.75);
  // 放樣、方量時只留這個構件清楚（其他變半透明），離開時還原；使用者自己隔離的不動
  function focus(s) { if (!S.isolate && !S.cats.some(c => isRB(c) && S.xray)) { S.isolate = new Set([`${s.ci}:${s.k}`]); iso = true; applyState(); } const b = elBox(S.cats[s.ci], s.k); if (innerWidth < 700) b.min.y -= (b.max.y - b.min.y) * 1.1 + 4; frame(b, DIR.clone()); } // 手機下半部被面板蓋住，構件往上放
  function leave() { clearMarks(); if (iso) { iso = false; S.isolate = null; } }
  function win(s, title, body, name) {
    const w = $('info'), cat = S.cats[s.ci], e = cat.els[s.k]; cur = s;
    w.classList.remove('hide'); w.classList.add('wide'); w.innerHTML = `<header><button class="back" title="${t('返回')}">←</button><span>${esc(t(title))}${t('：')}${esc(tc(name || nameOf(cat, e)))}</span><button class="x">×</button></header><div class="body site">${body}</div>`;
    w.querySelector('.back').onclick = () => { select(s); }; w.querySelector('.x').onclick = () => select(null); C.dragWin(w);
    return w.querySelector('.body');
  }
  async function saveCsv(rows, name) {
    const txt = '\ufeff' + rows.map(r => r.map(c => /[",\n]/.test(c) ? `"${String(c).replace(/"/g, '""')}"` : c).join(',')).join('\r\n');
    const a = document.createElement('a'), u = URL.createObjectURL(new Blob([txt], { type: 'text/csv;charset=utf-8' })); a.href = u; a.download = name + '.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(u), 5000);
  }
  async function copy(rows) { const x = rows.map(r => r.join('\t')).join('\n'); try { await navigator.clipboard.writeText(x); toast(t('已複製，可以直接貼到 Excel')); } catch { toast(t('這個瀏覽器不讓網頁複製')); } }
  const outBtns = () => `<div class="row">${EMBED ? '' : `<button class="btn pri" data-x="csv">${t('匯出 CSV')}</button>`}<button class="btn" data-x="copy">${t('複製表格')}</button></div>`;

  // 水平面的高程（面積 > 0.5 m²）：柱底、井基頂、梁底…
  function levels(cat, e) {
    const M = new Map(), p = cat.pos, ix = cat.idx;
    for (let i = e.i0; i < e.i0 + e.ic; i += 3) {
      const a = ix[i] * 3, b = ix[i + 1] * 3, c = ix[i + 2] * 3; if (Math.abs(p[a + 1] - p[b + 1]) > 1e-3 || Math.abs(p[a + 1] - p[c + 1]) > 1e-3) continue;
      const A = ((p[b] - p[a]) * (p[c + 2] - p[a + 2]) - (p[c] - p[a]) * (p[b + 2] - p[a + 2])) / 2, k = Math.round(p[a + 1] * 100) / 100, o = M.get(k) || { y: k, up: 0, dn: 0 }; if (A < 0) o.up -= A; else o.dn += A; M.set(k, o);
    }
    const L = [...M.values()].filter(o => Math.max(o.up, o.dn) > 0.5).sort((a, b) => a.y - b.y); if (L.length <= 10) return L;
    const keep = new Set([L[0], L.at(-1), ...[...L].sort((a, b) => Math.max(b.up, b.dn) - Math.max(a.up, a.dn)).slice(0, 8)]); return L.filter(o => keep.has(o));
  }

  // ---------------- 1 放樣座標 ----------------
  function setout(s) {
    const cat = S.cats[s.ci], e = cat.els[s.k], box = elBox(cat, s.k), lv = levels(cat, e);
    if (!lv.length || lv[0].y - box.min.y > .02) lv.unshift({ y: box.min.y, up: 0, dn: 1 }); if (box.max.y - lv.at(-1).y > .02) lv.push({ y: box.max.y, up: 1, dn: 0 });
    const st = { on: new Set([(/井式基礎|基樁/.test(e.f) ? lv.at(-1) : lv[0]).y]), // 井基、基樁放樣看頂面
      extra: [], all: false, ne: load('order', 'NE') === 'NE' };
    function calc() {
      const rows = [], cd = code(cat, e); let g = 0;
      for (const y of [...st.on].sort((a, b) => a - b)) {
        const l = lv.find(o => o.y === y), h = l ? (l.dn >= l.up ? y + .01 : y - .01) : y; // 水平面剛好切不到，往構件內側 1 cm 取斷面
        const LP = sectionLoops(cat.pos, cat.idx, e.i0, e.i0 + e.ic, h); LP.sort((a, b) => a.hole - b.hole || Math.abs(area(b.pts)) - Math.abs(area(a.pts)));
        for (const lp of LP) {
          const d = describe(lp.pts, st.all); g++; const pre = `${cd}-${g}`, ty = lp.hole ? t('中空') : LP.filter(x => !x.hole).length > 1 ? t('第 {n} 支', { n: LP.filter(x => !x.hole).indexOf(lp) + 1 }) : '';
          const add = (n, p, note, c) => { const v = new THREE.Vector3(p[0], y, p[1]), [E, N] = toEN(v); rows.push({ n: `${pre}${n}`, E, N, H: y, note: [ty, note].filter(Boolean).join(' '), v, c }); };
          add('C', d.c, d.circle ? `${t('圓心')} R=${d.circle.toFixed(3)}` : `${t('中心')} ${d.L.toFixed(2)}×${d.W.toFixed(2)} m ${t('長向方位角')} ${d.az.toFixed(3)}°`, 1);
          const DIR = ['北', '東北', '東', '東南', '南', '西南', '西', '西北'];
          d.pts.forEach((p, i) => add('-' + (i + 1), p, d.circle ? t(DIR[i]) : t('角點')));
        }
      }
      return rows;
    }
    function draw() {
      const rows = calc(); clearMarks(); const many = rows.length > 60;
      rows.forEach(r => many ? r.c && dot(r.v, r.n, 1) : dot(r.v, r.n.slice(code(cat, e).length + 1), r.c));
      const c = rows.find(r => r.c), A = c && AL ? near(c.E, c.N, c.H).slice(0, 2) : [];
      const b = win(s, '放樣座標', `<div class="chips">${[...lv, ...st.extra.map(y => ({ y }))].map(l => `<button class="${st.on.has(l.y) ? 'on' : ''}" data-y="${l.y}">EL ${l.y.toFixed(2)}${l === lv[0] ? ` ${t('底')}` : l === lv.at(-1) ? ` ${t('頂')}` : ''}</button>`).join('')}</div>
        <div class="row"><label>${t('其他高程')} <input type="text" inputmode="decimal" id="sty" style="width:86px"></label><button class="btn sm" id="stadd">${t('加入')}</button><label><input type="checkbox" id="stall" ${st.all ? 'checked' : ''}> ${t('含凹槽等轉折點')}</label></div>
        <div class="tw"><table class="pt"><tr><th>${t('點號')}</th>${st.ne ? '<th>N</th><th>E</th>' : '<th>E</th><th>N</th>'}<th>H</th></tr>${rows.map(r => `<tr class="${r.c ? 'c' : ''}"><td title="${esc(r.note)}">${esc(r.n)}</td>${(st.ne ? [r.N, r.E] : [r.E, r.N]).map(v => `<td class="n">${v.toFixed(3)}</td>`).join('')}<td class="n">${r.H.toFixed(3)}</td></tr>${r.c ? `<tr class="nt"><td colspan="4">${esc(r.note)}</td></tr>` : ''}`).join('') || `<tr><td colspan="4" class="mut">${t('這個高程沒有斷面')}</td></tr>`}</table></div>
        ${A.length ? `<p>${t('中心里程')}：${A.map(a => `<b>${staTxt(a.sta, 3)}</b> ${offTxt(a.off)}`).join('；')}</p>` : ''}
        ${outBtns()}<div class="row"><label>${t('欄位順序')} <select id="stor"><option value="NE">${t('點號')}, N, E, H</option><option value="EN">${t('點號')}, E, N, H</option></select></label></div>
        <p class="mut">${t('座標取自 3D 模型（TWD97 TM2）。放樣前請和圖說、控制點核對。')}</p>`);
      b.querySelectorAll('[data-y]').forEach(x => x.onclick = () => { const y = +x.dataset.y; st.on.has(y) ? st.on.delete(y) : st.on.add(y); draw(); });
      $('stadd').onclick = () => { const y = parseFloat($('sty').value); if (!(y >= box.min.y && y <= box.max.y)) { toast(t('請輸入 {a}～{b} 之間的高程', { a: fmt(box.min.y, 2), b: fmt(box.max.y, 2) })); return; } if (!lv.some(l => l.y === y) && !st.extra.includes(y)) st.extra.push(y); st.on.add(y); draw(); };
      $('sty').onkeydown = ev => { if (ev.key === 'Enter') $('stadd').click(); };
      $('stall').onchange = ev => { st.all = ev.target.checked; draw(); };
      $('stor').value = st.ne ? 'NE' : 'EN'; $('stor').onchange = ev => { st.ne = ev.target.value === 'NE'; save('order', ev.target.value); draw(); };
      const tbl = () => [[t('點號'), ...(st.ne ? ['N', 'E'] : ['E', 'N']), 'H', t('註記')], ...rows.map(r => [r.n, ...(st.ne ? [r.N, r.E] : [r.E, r.N]).map(v => v.toFixed(3)), r.H.toFixed(3), r.note])];
      b.querySelector('[data-x=csv]')?.addEventListener('click', () => saveCsv(tbl(), `${t('放樣座標')}_${code(cat, e)}`)); b.querySelector('[data-x=copy]').onclick = () => copy(tbl());
    }
    focus(s); alReady.then(() => { if (S.sel === s) draw(); });
  }

  // ---------------- 2 澆置方量 ----------------
  function pour(s) {
    const cat = S.cats[s.ci], e = cat.els[s.k], box = elBox(cat, s.k), lo = Math.floor(box.min.y * 1000) / 1000, hi = Math.ceil(box.max.y * 1000) / 1000;
    const vol = h => volBelow(cat.pos, cat.idx, e.i0, e.i0 + e.ic, h), tot = vol(hi + 1);
    const b = win(s, '澆置方量', `<table class="kv"><tr><td>${t('從高程')}</td><td><input type="text" inputmode="decimal" id="pa" value="${lo.toFixed(2)}"></td></tr><tr><td>${t('澆到高程')}</td><td><input type="text" inputmode="decimal" id="pb" value="${hi.toFixed(2)}"></td></tr>
      <tr><td>${t('每車')} m³</td><td><input type="text" inputmode="decimal" id="pt" value="${esc(load('truck', '6'))}"></td></tr><tr><td>${t('損耗')} %</td><td><input type="text" inputmode="decimal" id="pl" value="${esc(load('loss', '0'))}"></td></tr>
      <tr><td>${t('分層高度')} m</td><td><input type="text" inputmode="decimal" id="ph" placeholder="${t('不分層')}"></td></tr></table>
      <div id="pr"></div><p class="mut">${t('依 3D 模型體積計算，沒有扣鋼筋、鋼構架和預埋管。整個構件 {v} m³。', { v: fmt(tot, 1) })}</p>`);
    const num = id => parseFloat($(id).value);
    function draw() {
      let a = num('pa'), z = num('pb'); const tr = num('pt'), ls = num('pl') || 0, step = num('ph'), out = $('pr'); clearMarks();
      if (!(z > a) || !(tr > 0)) { out.innerHTML = `<p class="mut">${t('「澆到高程」要比「從高程」高，每車方量要大於 0。')}</p>`; return; }
      a = Math.max(a, lo); z = Math.min(z, hi); if (!(z > a)) { out.innerHTML = `<p class="mut">${t('這個範圍不在構件內（{a}～{b}）。', { a: fmt(lo, 2), b: fmt(hi, 2) })}</p>`; return; }
      save('truck', tr); save('loss', ls); const k = 1 + ls / 100, cars = v => Math.ceil(v * k / tr - 1e-6), V = vol(z) - vol(a);
      const cut = step > 0.1 ? (() => { const L = [a]; while (L.at(-1) + step < z - 1e-6 && L.length < 200) L.push(L.at(-1) + step); return [...L, z]; })() : null;
      out.innerHTML = `<div class="big2"><b>${fmt(V * k, 1)}</b> m³ <span>${t('約 {n} 車', { n: cars(V) })}</span></div>${ls ? `<p class="mut">${t('模型體積 {v} m³，加損耗 {p}%', { v: fmt(V, 1), p: ls })}</p>` : ''}
        ${cut ? `<table class="pt"><tr><th>#</th><th>EL</th><th class="n">m³</th><th class="n">${t('車')}</th></tr>${cut.slice(1).map((h, i) => { const v = vol(h) - vol(cut[i]); return `<tr><td>${i + 1}</td><td>${cut[i].toFixed(2)}～${h.toFixed(2)}</td><td class="n">${fmt(v * k, 1)}</td><td class="n">${cars(v)}</td></tr>`; }).join('')}</table>` : ''}`;
      for (const [y, c, d] of [[a, 0x22d3ee, .01], [z, 0xf59e0b, -.01]]) sectionLoops(cat.pos, cat.idx, e.i0, e.i0 + e.ic, y + d).forEach(l => ring(l.pts, y, c));
    }
    b.querySelectorAll('input').forEach(i => i.oninput = draw); draw(); focus(s);
  }

  // ---------------- 3 鋼筋表 ----------------
  const RBF = ['Piers', 'Abutments', 'Caissons', 'Piles', 'Deck'];
  const getRB = f => RBJ[f] ||= fetch(`data/RB_${f}.json${S.ver}`).then(r => r.ok ? r.json() : { els: [] }).catch(() => ({ els: [] }));
  function rebarHost(cat, e) { // 這個構件的鋼筋在哪個檔、主體叫什麼、圖面鋼筋表的名稱
    if (/^RB_/.test(cat.key)) return { file: cat.key.slice(3), host: cat.props?.get(e.id)?.主體 };
    if (/井式基礎/.test(e.f)) return { file: 'Caissons', host: `井式基礎 ${e.t}` };
    if (cat.key === 'OST_StructuralColumns' && /^P\d+$/.test(e.t)) return { file: 'Piers', host: `橋墩 ${e.t}` };
    if (cat.key === 'OST_StructuralColumns' && /^A\d$/.test(e.t)) return { file: 'Abutments', host: `橋台 ${e.t}` };
    if (/擋土牆基樁/.test(e.f)) return { file: 'Piles', id: e.id };
    if (cat.key === 'OST_StructuralFraming' && /箱型組合斷面樑/.test(e.f)) return { file: 'Deck', girder: e.id };
    return null;
  }
  const spacing = (sp, file) => { const m = String(sp).match(/@\s*(\d+)/); return m ? (file === 'Deck' ? m[1] / 10 : +m[1]) + ' cm' : ''; };
  const sizes = sp => [...new Set([...phi(sp).matchAll(/(\d+)φ/g)].map(m => +m[1]))].map(d => `D${d}${NO[d] ? `（#${NO[d]}）` : ''}`).join('、');
  const wt = p => p['重量（概算）'] || p['重量（估算）'] || '';
  // 點到鋼筋時，把重點放在資訊視窗最上面
  function rebarSummary(cat, e) {
    const p = cat.props?.get(e.id); if (!p) return ''; const r = [['鋼筋編號', p['鋼筋編號']], ['位置', p['位置']], ['規格', phi(p['規格'])], ['號數', sizes(p['規格'])], ['間距', spacing(p['規格'], cat.key.slice(3))], ['支數', p['數量']], ['總長', p['總長']], ['重量', wt(p)], ['構件', p['主體']]];
    return `<table class="kv rbsum">${r.filter(x => x[1]).map(([a, b]) => `<tr><td>${t(a)}</td><td>${a === '位置' || a === '構件' || a === '支數' ? tcx(b) : esc(b)}</td></tr>`).join('')}</table>`;
  }
  async function rebar(s) {
    const cat = S.cats[s.ci], e = cat.els[s.k], H = rebarHost(cat, e); win(s, '鋼筋表', `<p class="mut">${t('讀取中…')}</p>`);
    const [J, T] = await Promise.all([getRB(H.file), tabs ||= fetch('data/rebar_tables.json').then(r => r.ok ? r.json() : {}).catch(() => ({}))]); if (cur !== s || S.sel !== s) return;
    if (H.id || H.girder) H.host = J.els.find(x => H.id ? x.p['元件 ID'] === H.id : String(x.p['所在箱梁'] || '').includes(`ID ${H.girder}）`))?.p.主體;
    const L = J.els.filter(x => x.p.主體 === H.host), tb = T[(H.host || '').replace(/^(橋墩|橋台) /, '').replace('井式基礎', '井基')];
    const done = new Set(L.flatMap(x => plain(x.p['鋼筋編號'] || '').split(/[／、]/)));
    const rows = L.map(x => ({ m: x.p['鋼筋編號'], pos: x.p['位置'], sp: phi(x.p['規格']), n: x.p['數量'] || '', len: x.p['總長'], w: wt(x.p) }));
    const rest = (tb?.rows || []).filter(r => !done.has(plain(r[0]))).map(r => ({ m: r[0], pos: r[2] || '', sp: r[1], no: 1 }));
    const sum = L.reduce((a, x) => a + (parseFloat(wt(x.p).replace(/,/g, '')) || 0), 0), src = tb?.src || L[0]?.p['資料來源'] || '';
    const three = L.length && !EMBED, has3 = S.cats.some(isRB), nd = C.dwgRebar?.(cat, s.k, H.host) || [];
    const b = win(s, '鋼筋表', `${tb?.type ? `<p>${esc(tb.type)}</p>` : ''}<div class="row">${three ? `<button class="btn pri" id="rb3">${t(has3 ? '只看這裡的鋼筋' : '在 3D 看鋼筋')}</button>` : ''}${nd.length ? `<button class="btn" id="rbd">${t('配筋圖 {n} 張', { n: nd.length })}</button>` : ''}</div>
      ${rows.length + rest.length ? `<div class="tw"><table class="pt rb"><tr><th>${t('編號')}</th><th>${t('位置')}</th><th>${t('規格')}</th><th>${t('支數')}</th><th class="n">${t('重量')}</th></tr>
      ${rows.map(r => `<tr><td>${esc(r.m)}</td><td>${tcx(r.pos)}</td><td>${tcx(r.sp)}</td><td>${tcx(r.n)}</td><td class="n">${esc(r.w)}</td></tr>`).join('')}
      ${rest.length ? `<tr class="nt"><td colspan="5">${t('圖上有、3D 沒畫的（繫筋、支承座等）')}</td></tr>${rest.map(r => `<tr class="no"><td>${esc(r.m)}</td><td>${tcx(r.pos)}</td><td colspan="3">${esc(r.sp)}</td></tr>`).join('')}` : ''}</table></div>
      ${sum ? `<p>${t('3D 有畫的鋼筋合計約 {w} t', { w: fmt(sum, 1) })}</p>` : ''}${outBtns()}` : `<p class="mut">${t('這個構件沒有鋼筋資料。')}</p>`}
      ${src ? `<p class="mut">${t('來源：')}${esc(src)}</p>` : ''}<p class="mut">${t('重量是概算，不含搭接、續接和繫筋。下料和施工以簽名版圖說為準。')}</p>`, H.host);
    const all = () => [[t('編號'), t('位置'), t('規格'), t('支數'), t('總長'), t('重量')], ...[...rows, ...rest].map(r => [r.m, r.pos, r.sp, r.n || '', r.len || '', r.w || t('3D 沒畫')])];
    b.querySelector('[data-x=csv]')?.addEventListener('click', () => saveCsv(all(), `${t('鋼筋表')}_${H.host || code(cat, e)}`)); b.querySelector('[data-x=copy]')?.addEventListener('click', () => copy(all()));
    if ($('rbd')) $('rbd').onclick = () => C.openDwg(nd, H.host);
    if ($('rb3')) $('rb3').onclick = () => {
      if (!has3) { const mb = Math.round(C.rebarMB()); if (!confirm(t('要另外下載約 {mb} MB 的鋼筋模型並重新開啟頁面，繼續？', { mb }))) return; location.href = `?m=check&rebar=1&el=${encodeURIComponent(elKey(cat, e, H))}`; return; }
      showRebar(H.host, s);
    };
  }
  const elKey = (cat, e, H) => { if (!isRB(cat)) return keyOf(cat, e); const h = H.host || ''; const m = h.match(/^(?:橋墩|橋台) (.+)$/); return m ? m[1] : h.startsWith('井式基礎 ') ? 'W-' + h.slice(5) : 'ID' + e.id; };
  function showRebar(host, s) {
    const keep = new Set([`${s.ci}:${s.k}`]);
    return Promise.all(S.cats.filter(isRB).map(async x => {
      if (!x.props) { const j = await getRB(x.key.slice(3)); x.props = new Map(j.els.map(q => [q.id, q.p])); }
      x.els.forEach((e, k) => { if (x.props.get(e.id)?.主體 === host) { keep.add(`${x.ci}:${k}`); x.on = true; } });
    })).then(() => { iso = false; S.isolate = S.only = keep; C.setXray(true); applyState(); frame(elBox(S.cats[s.ci], s.k)); toast(t('點鋼筋看號數、間距、支數；「全部顯示」回到整個模型'), 4500); });
  }

  // ---------------- 5 里程 ----------------
  const offTxt = o => Math.abs(o) < .005 ? t('在中心線上') : t(o > 0 ? '右 {n} m' : '左 {n} m', { n: Math.abs(o).toFixed(2) });
  function near(E, N, H, max) { const L = AL ? AL.near(E, N, max) : []; if (H !== undefined && L.length > 1) L.sort((a, b) => Math.max(0, H - a.H - 3) + Math.max(0, a.H - H) * .2 + a.dist - (Math.max(0, H - b.H - 3) + Math.max(0, b.H - H) * .2 + b.dist)); return L; }
  let PR = null;
  const piers = () => PR ||= S.cats.flatMap(c => c.key === 'OST_StructuralColumns' ? c.els.flatMap((e, k) => /^(P\d+|A\d)$/.test(e.t) ? (b => [{ n: e.t, p: b.getCenter(new THREE.Vector3()), s: { ci: c.ci, k } }])(elBox(c, k)) : []) : []);
  function nearPier(E, N) { const q = fromEN(E, N); let b = null; for (const p of piers()) { const d = Math.hypot(p.p.x - q.x, p.p.z - q.z); if (!b || d < b.d) b = { ...p, d }; } return b; }
  // 位置面板用的表格列：目前里程、最近橋墩
  function posRows(E, N, H) {
    const L = near(E, N, H, 60).slice(0, 3), p = nearPier(E, N); let h = '';
    if (AL) h += `<tr><td>${t('里程')}</td><td>${L.map(a => `<b>${staTxt(a.sta)}</b> ${offTxt(a.off)}${L.length > 1 ? ` <span class="mut">${t('路面')} EL ${a.H.toFixed(1)}</span>` : ''}`).join('<br>') || t('離主線超過 60 m')}</td></tr>`;
    if (p) h += `<tr><td>${t('最近橋墩')}</td><td><a href="#" data-pier="${p.n}">${p.n}</a>　${fmt(p.d, 1)} m</td></tr>`;
    return h;
  }
  function staBox() {
    if (!AL) return ''; const r = S.sta; let h = `<h3>${t('里程查詢')}</h3><div class="row"><input type="text" id="sin" placeholder="${t('例：7+035')}" value="${r ? esc(r.q) : ''}" style="flex:1"><button class="btn pri" id="sgo">${t('前往')}</button></div>`;
    if (r) { const p = nearPier(r.E, r.N); h += `<table class="kv"><tr><td>${t('里程')}</td><td><b>${staTxt(r.sta, 3)}</b></td></tr><tr><td>TWD97</td><td>E ${fmt(r.E)}<br>N ${fmt(r.N)}</td></tr><tr><td>${t('設計路面高程')}</td><td>${fmt(r.H)}</td></tr><tr><td>${t('方位角')}</td><td>${r.az.toFixed(4)}°</td></tr>${p ? `<tr><td>${t('最近橋墩')}</td><td><a href="#" data-pier="${p.n}">${p.n}</a>　${fmt(p.d, 1)} m</td></tr>` : ''}</table>`; }
    return h;
  }
  function bindLocate(P) {
    P.querySelectorAll('[data-pier]').forEach(a => a.onclick = ev => { ev.preventDefault(); const p = piers().find(x => x.n === a.dataset.pier); if (p) { select(p.s); frame(elBox(S.cats[p.s.ci], p.s.k)); } });
    if (!$('sgo')) return;
    $('sgo').onclick = () => { const q = $('sin').value, v = parseSta(q); if (isNaN(v)) { toast(t('請輸入里程，例如 7+035')); return; } if (v < AL.s0 || v > AL.s1) { toast(t('主線里程是 {a}～{b}', { a: staTxt(AL.s0, 0), b: staTxt(AL.s1, 0) }), 3500); return; } gotoSta(v, q); };
    $('sin').onkeydown = ev => { if (ev.key === 'Enter') $('sgo').click(); };
  }
  function gotoSta(v, q = staTxt(v)) { if (iso) { leave(); applyState(); } const a = AL.at(v); S.sta = { ...a, q }; C.markAt(a.E, a.N, a.H, staTxt(v)); C.openLocate(); }

  // ---------------- 6 用網址直接開構件（QR 貼紙） ----------------
  const keyOf = (cat, e) => /井式基礎/.test(e.f) ? 'W-' + e.t : cat.key === 'OST_StructuralColumns' && /^(P\d+|A\d)$/.test(e.t) ? e.t : 'ID' + e.id;
  function openEl(q, rebarToo) {
    for (const c of S.cats) for (let k = 0; k < c.els.length; k++) if (!isRB(c) && (q === keyOf(c, c.els[k]) || q === 'ID' + c.els[k].id)) {
      const s = { ci: c.ci, k }, H = rebarHost(c, c.els[k]); select(s); focus(s); if (rebarToo && H?.host) showRebar(H.host, s); return true;
    }
    toast(t('模型裡沒有 {p}', { p: q }), 4000); return false;
  }

  // 資訊視窗的按鈕列
  function buttons(w, s) {
    const cat = S.cats[s.ci], e = cat.els[s.k], rb = isRB(cat), solid = !rb && !/Toposolid|Railing|MechanicalEquipment|Site/.test(cat.key), H = rebarHost(cat, e);
    const B = [...(solid ? [['setout', '放樣座標'], ...(isConc(cat, e) ? [['pour', '澆置方量']] : [])] : []), ...(H ? [['rebar', '鋼筋表']] : [])]; if (!B.length) return;
    const r = document.createElement('div'); r.className = 'row siterow'; r.innerHTML = B.map(([a, n]) => `<button class="btn sm pri" data-s="${a}">${t(n)}</button>`).join('');
    w.querySelector('.body .row').after(r); r.onclick = async ev => { const a = ev.target.dataset.s; if (!a) return; if (a === 'setout') setout(s); if (a === 'pour') pour(s); if (a === 'rebar') { if (rb && !cat.props) { const j = await getRB(cat.key.slice(3)); cat.props = new Map(j.els.map(x => [x.id, x.p])); } rebar(s); } };
  }
  const isConc = (cat, e) => !(cat.key === 'OST_StructuralColumns' && /^UB-/.test(e.f)) && !(cat.key === 'OST_StructuralFraming' && !/P\d+-(\d|A)|GD/.test(e.f + e.t)) && cat.key !== 'OST_BridgeDecks' && !(cat.key === 'OST_GenericModel' && !/基樁|止震塊/.test(e.f)) && cat.key !== 'OST_Floors';
  const frameLbl = place => { for (const m of marks) if (m.lbl) place(m.lbl, m.p); };
  return { buttons, rebarSummary, posRows, staBox, bindLocate, leave, frameLbl, openEl, gotoSta, ready: alReady, get align() { return AL; } };
}

window.i18nAdd({
  id: {
    '返回': 'Kembali', '放樣座標': 'Koordinat stake-out', '澆置方量': 'Volume cor', '鋼筋表': 'Daftar tulangan', '已複製，可以直接貼到 Excel': 'Tersalin, tempel langsung ke Excel', '這個瀏覽器不讓網頁複製': 'Browser ini tidak mengizinkan salin', '匯出 CSV': 'Ekspor CSV', '複製表格': 'Salin tabel',
    '中空': 'rongga', '第 {n} 支': 'kolom {n}', '圓心': 'Pusat lingkaran', '中心': 'Pusat', '長向方位角': 'azimut sisi panjang', '北': 'U', '東北': 'TL', '東': 'T', '東南': 'TG', '南': 'S', '西南': 'BD', '西': 'B', '西北': 'BL', '角點': 'Sudut', '底': 'bawah', '頂': 'atas', '其他高程': 'Elevasi lain', '加入': 'Tambah', '含凹槽等轉折點': 'Termasuk titik takikan', '點號': 'No. titik', '這個高程沒有斷面': 'Tidak ada penampang di elevasi ini', '中心里程': 'STA pusat', '欄位順序': 'Urutan kolom', '註記': 'Keterangan',
    '座標取自 3D 模型（TWD97 TM2）。放樣前請和圖說、控制點核對。': 'Koordinat dari model 3D (TWD97 TM2). Cocokkan dengan gambar dan titik kontrol sebelum stake-out.', '請輸入 {a}～{b} 之間的高程': 'Masukkan elevasi antara {a}–{b}',
    '從高程': 'Dari elevasi', '澆到高程': 'Cor sampai elevasi', '每車': 'Per truk', '損耗': 'Susut', '分層高度': 'Tinggi per lapis', '不分層': 'tanpa lapis', '依 3D 模型體積計算，沒有扣鋼筋、鋼構架和預埋管。整個構件 {v} m³。': 'Dihitung dari volume model 3D, tanpa dikurangi tulangan, rangka baja, dan pipa. Seluruh elemen {v} m³.', '「澆到高程」要比「從高程」高，每車方量要大於 0。': '"Cor sampai" harus lebih tinggi dari "Dari", dan volume truk harus lebih dari 0.', '這個範圍不在構件內（{a}～{b}）。': 'Rentang di luar elemen ({a}–{b}).', '約 {n} 車': '± {n} truk', '模型體積 {v} m³，加損耗 {p}%': 'Volume model {v} m³, ditambah susut {p}%', '車': 'Truk',
    '鋼筋編號': 'No. tulangan', '規格': 'Spesifikasi', '號數': 'Nomor', '間距': 'Jarak', '支數': 'Jumlah', '總長': 'Panjang total', '重量': 'Berat', '構件': 'Elemen', '編號': 'No.', '只看這裡的鋼筋': 'Tampilkan tulangan ini saja', '在 3D 看鋼筋': 'Lihat tulangan di 3D', '配筋圖 {n} 張': '{n} gambar tulangan', '圖上有、3D 沒畫的（繫筋、支承座等）': 'Ada di gambar, tidak ada di 3D (pengikat, dudukan, dll.)', '3D 有畫的鋼筋合計約 {w} t': 'Total tulangan di 3D ± {w} t', '這個構件沒有鋼筋資料。': 'Tidak ada data tulangan untuk elemen ini.', '來源：': 'Sumber: ', '3D 沒畫': 'tidak di 3D',
    '重量是概算，不含搭接、續接和繫筋。下料和施工以簽名版圖說為準。': 'Berat perkiraan, tanpa sambungan dan pengikat. Untuk potong besi dan pelaksanaan, ikuti gambar bertanda tangan.', '要另外下載約 {mb} MB 的鋼筋模型並重新開啟頁面，繼續？': 'Perlu unduh model tulangan ± {mb} MB dan muat ulang halaman. Lanjut?', '點鋼筋看號數、間距、支數；「全部顯示」回到整個模型': 'Ketuk tulangan untuk nomor, jarak, jumlah; "Tampilkan semua" untuk kembali',
    '在中心線上': 'di as jalan', '右 {n} m': 'kanan {n} m', '左 {n} m': 'kiri {n} m', '里程': 'STA', '路面': 'Jalan', '離主線超過 60 m': 'Lebih dari 60 m dari as jalan', '最近橋墩': 'Pilar terdekat', '里程查詢': 'Cari STA', '例：7+035': 'Contoh: 7+035', '設計路面高程': 'Elevasi jalan rencana', '方位角': 'Azimut', '請輸入里程，例如 7+035': 'Masukkan STA, mis. 7+035', '主線里程是 {a}～{b}': 'STA jalan utama {a}–{b}', '模型裡沒有 {p}': '{p} tidak ada di model',
    '構件 QR 貼紙': 'Stiker QR elemen', '列印 QR 貼紙': 'Cetak stiker QR', '每墩貼一張，手機掃了就開該墩的模型。': 'Tempel satu di tiap pilar; pindai untuk membuka modelnya.',
  },
  vi: {
    '返回': 'Quay lại', '放樣座標': 'Tọa độ định vị', '澆置方量': 'Khối lượng đổ', '鋼筋表': 'Bảng cốt thép', '已複製，可以直接貼到 Excel': 'Đã chép, dán thẳng vào Excel', '這個瀏覽器不讓網頁複製': 'Trình duyệt không cho sao chép', '匯出 CSV': 'Xuất CSV', '複製表格': 'Chép bảng',
    '中空': 'rỗng', '第 {n} 支': 'cột {n}', '圓心': 'Tâm tròn', '中心': 'Tâm', '長向方位角': 'phương vị cạnh dài', '北': 'B', '東北': 'ĐB', '東': 'Đ', '東南': 'ĐN', '南': 'N', '西南': 'TN', '西': 'T', '西北': 'TB', '角點': 'Góc', '底': 'đáy', '頂': 'đỉnh', '其他高程': 'Cao độ khác', '加入': 'Thêm', '含凹槽等轉折點': 'Gồm điểm rãnh', '點號': 'Số điểm', '這個高程沒有斷面': 'Không có mặt cắt ở cao độ này', '中心里程': 'Lý trình tâm', '欄位順序': 'Thứ tự cột', '註記': 'Ghi chú',
    '座標取自 3D 模型（TWD97 TM2）。放樣前請和圖說、控制點核對。': 'Tọa độ lấy từ mô hình 3D (TWD97 TM2). Đối chiếu bản vẽ và mốc khống chế trước khi định vị.', '請輸入 {a}～{b} 之間的高程': 'Nhập cao độ từ {a} đến {b}',
    '從高程': 'Từ cao độ', '澆到高程': 'Đổ đến cao độ', '每車': 'Mỗi xe', '損耗': 'Hao hụt', '分層高度': 'Chiều cao mỗi lớp', '不分層': 'không chia lớp', '依 3D 模型體積計算，沒有扣鋼筋、鋼構架和預埋管。整個構件 {v} m³。': 'Tính theo thể tích mô hình 3D, chưa trừ cốt thép, khung thép và ống. Toàn cấu kiện {v} m³.', '「澆到高程」要比「從高程」高，每車方量要大於 0。': '"Đổ đến" phải cao hơn "Từ", và khối lượng mỗi xe phải lớn hơn 0.', '這個範圍不在構件內（{a}～{b}）。': 'Ngoài phạm vi cấu kiện ({a}–{b}).', '約 {n} 車': '≈ {n} xe', '模型體積 {v} m³，加損耗 {p}%': 'Thể tích mô hình {v} m³, cộng hao hụt {p}%', '車': 'Xe',
    '鋼筋編號': 'Số hiệu thép', '規格': 'Quy cách', '號數': 'Đường kính', '間距': 'Khoảng cách', '支數': 'Số thanh', '總長': 'Tổng dài', '重量': 'Khối lượng', '構件': 'Cấu kiện', '編號': 'Số', '只看這裡的鋼筋': 'Chỉ xem thép này', '在 3D 看鋼筋': 'Xem thép trong 3D', '配筋圖 {n} 張': '{n} bản vẽ thép', '圖上有、3D 沒畫的（繫筋、支承座等）': 'Có trên bản vẽ, chưa vẽ 3D (đai móc, gối, v.v.)', '3D 有畫的鋼筋合計約 {w} t': 'Tổng thép trong 3D ≈ {w} t', '這個構件沒有鋼筋資料。': 'Cấu kiện này không có dữ liệu thép.', '來源：': 'Nguồn: ', '3D 沒畫': 'không có trong 3D',
    '重量是概算，不含搭接、續接和繫筋。下料和施工以簽名版圖說為準。': 'Khối lượng ước tính, chưa gồm nối chồng và đai móc. Cắt thép và thi công theo bản vẽ có chữ ký.', '要另外下載約 {mb} MB 的鋼筋模型並重新開啟頁面，繼續？': 'Cần tải thêm mô hình thép ≈ {mb} MB và mở lại trang. Tiếp tục?', '點鋼筋看號數、間距、支數；「全部顯示」回到整個模型': 'Chạm vào thép để xem đường kính, khoảng cách, số thanh; "Hiện tất cả" để quay lại',
    '在中心線上': 'trên tim đường', '右 {n} m': 'phải {n} m', '左 {n} m': 'trái {n} m', '里程': 'Lý trình', '路面': 'Mặt đường', '離主線超過 60 m': 'Cách tim đường hơn 60 m', '最近橋墩': 'Trụ gần nhất', '里程查詢': 'Tìm lý trình', '例：7+035': 'Ví dụ: 7+035', '設計路面高程': 'Cao độ mặt đường thiết kế', '方位角': 'Phương vị', '請輸入里程，例如 7+035': 'Nhập lý trình, ví dụ 7+035', '主線里程是 {a}～{b}': 'Lý trình tuyến chính {a}–{b}', '模型裡沒有 {p}': 'Mô hình không có {p}',
    '構件 QR 貼紙': 'Tem QR cấu kiện', '列印 QR 貼紙': 'In tem QR', '每墩貼一張，手機掃了就開該墩的模型。': 'Mỗi trụ dán một tem; quét để mở mô hình trụ đó.',
  },
});
