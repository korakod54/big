const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const TZ = "Asia/Bangkok";
const dayKey = (iso) => new Date(iso).toLocaleDateString("en-CA", { timeZone: TZ });
const hhmm = (iso) => new Date(iso).toLocaleTimeString("th-TH", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });
const dmy = (iso) => new Date(iso).toLocaleDateString("th-TH", { timeZone: TZ, weekday: "short", day: "numeric", month: "short" });
const dm = (iso) => new Date(iso).toLocaleDateString("th-TH", { timeZone: TZ, day: "numeric", month: "short" });
const FALLBACK = "assets/default-crest.svg";
const LIVE_URL = ""; // ← ใส่ URL ของ Worker สกอร์สด (เว้นว่าง = ไม่ใช้)

const store = {
  get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
};

let D = { matches: [], results: [], live: [], stats: {} };
let st = { tab: "fixtures", day: "all", leagues: new Set(store.get("lg", [])), q: "", quick: "", sort: "time" };

const QUICK = {
  hot: ["เอียงชัด (ชนะ ≥ 55%)", (m) => m.prediction.max_confidence >= 55],
  over: ["สูง 2.5 ≥ 60%", (m) => m.prediction.over_under_25.over >= 60],
  under: ["ต่ำ 2.5 ≥ 60%", (m) => m.prediction.over_under_25.under >= 60],
  btts: ["ยิงทั้งคู่ ≥ 60%", (m) => m.prediction.btts.yes >= 60],
};
const SORT = {
  conf: (a, b) => b.prediction.max_confidence - a.prediction.max_confidence,
  goals: (a, b) => b.prediction.over_under_25.over - a.prediction.over_under_25.over,
};

const crest = (t) => `<img src="${esc(t.crest || FALLBACK)}" alt="" loading="lazy" onerror="this.onerror=null;this.src='${FALLBACK}'">`;
const bar = (parts) => `<div class="bar">${parts.map(([w, c]) => `<i style="width:${w}%;background:${c}"></i>`).join("")}</div>`;
const pct = (n) => (n == null ? "–" : n + "%");
const dots = (f) => `<div class="dots">${(f || []).slice().reverse().map((r) => `<span class="dot ${r}">${{ W: "ช", D: "ส", L: "พ" }[r]}</span>`).join("") || "–"}</div>`;
const hrow = (r) => `<div class="hr"><span class="dt">${dm(r.date)}</span><span>${esc(r.home)}</span><b>${r.hs}-${r.as}</b><span class="t2">${esc(r.away)}</span></div>`;
const nxt = (n) => (n ? `<div class="hr"><span class="dt">${dm(n.date)}</span><span>${esc(n.home)}</span><b>vs</b><span class="t2">${esc(n.away)}</span></div>` : `<div class="hr"><span class="dt">–</span></div>`);
const pos = (s) => (s.pos ? `อันดับ ${s.pos} · ${s.pts} แต้ม` : "");

function sourceList() { return st.tab === "results" ? D.results : D.matches; }
function activeLeagues(src) {
  const have = new Set(src.map((m) => m.league_name));
  return new Set([...st.leagues].filter((l) => have.has(l)));
}

function filterBy(list) {
  const q = st.q.trim().toLowerCase();
  const act = activeLeagues(list);
  let out = list.filter((m) =>
    (!act.size || act.has(m.league_name)) &&
    (!q || (m.home_team.name + " " + m.away_team.name).toLowerCase().includes(q)) &&
    (st.day === "all" || dayKey(m.utcDate) === st.day) &&
    (st.tab !== "fixtures" || !st.quick || QUICK[st.quick][1](m)));
  if (st.tab === "fixtures" && st.sort !== "time") out = out.slice().sort(SORT[st.sort]);
  return out;
}

function factorsHtml(m) {
  const f = m.detail && m.detail.factors;
  if (!f) return `<div class="q">ข้อมูลของลีกนี้ไม่พอวิเคราะห์หลายปัจจัย ใช้ค่าเฉลี่ยกลาง</div>`;
  const H = esc(m.home_team.name), A = esc(m.away_team.name);
  const row = (l, a, b) => `<div class="fr"><span>${a}</span><em>${l}</em><span>${b}</span></div>`;
  const why = [];
  const de = f.elo[0] - f.elo[1];
  if (Math.abs(de) >= 50) why.push(`เรตติ้ง Elo ${de > 0 ? H : A} สูงกว่า ${Math.abs(de)} แต้ม`);
  const [fh, fa] = f.form;
  if (fh[1] >= 3 && fa[1] >= 3) {
    const d = fh[0] / fh[1] - fa[0] / fa[1];
    if (Math.abs(d) >= 0.8) why.push(`ฟอร์มล่าสุด ${d > 0 ? H : A} ดีกว่าชัดเจน`);
  }
  const da = f.attack[0] - f.attack[1];
  if (Math.abs(da) >= 20) why.push(`แนวรุก ${da > 0 ? H : A} เฉียบกว่า`);
  const dd = f.defense[0] - f.defense[1];
  if (Math.abs(dd) >= 20) why.push(`แนวรับ ${dd > 0 ? H : A} แน่นกว่า`);
  const [r1, r2] = f.rest;
  if (r1 != null && r2 != null && Math.abs(r1 - r2) >= 3 && Math.min(r1, r2) <= 4) why.push(`${r1 < r2 ? H : A} พักน้อยกว่า ${Math.abs(r1 - r2)} วัน`);
  const qual = { high: "ข้อมูลเพียงพอ", mid: "ข้อมูลพอใช้", low: "ข้อมูลน้อย ควรระวัง" }[f.quality];
  return `<div class="sec">ปัจจัยที่โมเดลใช้ (นอกจากประตู)</div>
    ${row("Elo", f.elo[0], f.elo[1])}${row("โจมตี (100 = เฉลี่ย)", f.attack[0], f.attack[1])}${row("ป้องกัน (100 = เฉลี่ย)", f.defense[0], f.defense[1])}
    ${row("ฟอร์ม (แต้ม)", `${fh[0]}/${fh[1] * 3}`, `${fa[0]}/${fa[1] * 3}`)}${row("พักมา (วัน)", r1 ?? "–", r2 ?? "–")}
    <div class="why">${why.length ? why.map((w) => `<span>• ${w}</span>`).join("") : "<span>ทั้งสองทีมใกล้เคียงกันในแทบทุกปัจจัย</span>"}</div>
    <div class="q">${qual} · นับเฉพาะนัดในลีกเดียวกัน</div>`;
}

function detailHtml(m) {
  const d = m.detail; if (!d) return "";
  const h2 = d.h2h;
  return `${factorsHtml(m)}
    <div class="sec">อันดับและฟอร์ม 5 นัดล่าสุด (ขวาสุด = ล่าสุด)</div>
    <div class="vs2"><div><b>${esc(m.home_team.name)}</b><span>${pos(d.home)}</span>${dots(d.home.form)}</div>
    <div><b>${esc(m.away_team.name)}</b><span>${pos(d.away)}</span>${dots(d.away.form)}</div></div>
    <div class="sec">${esc(m.home_team.name)} · เหย้าล่าสุด</div>${d.home.last.map(hrow).join("") || "–"}
    <div class="sec">${esc(m.away_team.name)} · เยือนล่าสุด</div>${d.away.last.map(hrow).join("") || "–"}
    <div class="sec">เจอกัน 5 ครั้งหลังสุด (${esc(m.home_team.name)} ชนะ ${h2.hw} · เสมอ ${h2.d} · แพ้ ${h2.aw})</div>${h2.rows.map(hrow).join("") || "–"}
    <div class="sec">นัดถัดไป</div>${nxt(d.home.next)}${nxt(d.away.next)}
    ${d.venue ? `<div class="sec">สนาม: ${esc(d.venue)}</div>` : ""}`;
}

function fixture(m, flat) {
  const p = m.prediction, w = p.win_probs, ou = p.over_under_25;
  const lead = w.home >= w.away ? ["เจ้าบ้าน", w.home] : ["เยือน", w.away];
  return `<details class="m"><summary>
    <div class="time">${hhmm(m.utcDate)}${m.detail && m.detail.matchday ? `<small>นัดที่ ${m.detail.matchday}</small>` : ""}</div>
    <div><div class="tm">${crest(m.home_team)}${esc(m.home_team.name)}</div><div class="tm">${crest(m.away_team)}${esc(m.away_team.name)}</div>${flat ? `<div class="lg2">${esc(m.league_name)} · ${dm(m.utcDate)}</div>` : ""}</div>
    <div class="pr">${lead[1]}%<span>${lead[0]}ชนะ</span></div>
    ${bar([[w.home, "var(--pitch)"], [w.draw, "var(--draw)"], [w.away, "var(--away)"]])}
  </summary>
  <div class="d">
    <div class="k"><b><span>เจ้าบ้าน / เสมอ / เยือน</span><em>${w.home} / ${w.draw} / ${w.away}</em></b></div>
    <div class="k"><b><span>สูง 2.5 / ต่ำ 2.5</span><em>${ou.over} / ${ou.under}</em></b>${bar([[ou.over, "var(--pitch)"], [ou.under, "var(--away)"]])}</div>
    <div class="k"><b><span>สูง 1.5</span><em>${p.over_under_15.over}%</em></b></div>
    <div class="k"><b><span>สูง 3.5</span><em>${p.over_under_35.over}%</em></b></div>
    <div class="k"><b><span>ทั้งสองทีมยิงได้</span><em>${p.btts.yes}%</em></b></div>
    <div class="k"><b><span>ประตูคาดการณ์</span><em>${p.xg_home} - ${p.xg_away}</em></b></div>
    <div class="sc">${p.top_scores.map((s) => `<div>${s.score}<small>${s.pct}%</small></div>`).join("")}</div>
    ${detailHtml(m)}
  </div></details>`;
}

function result(r) {
  const c = r.check;
  const mark = (ok, t) => `<span class="${ok ? "ok" : "no"}">${ok ? "✓" : "✗"} ${t}</span>`;
  const pickTh = { home: "เจ้าบ้าน", draw: "เสมอ", away: "เยือน" };
  return `<div class="res">
    <div><div class="tm">${crest(r.home_team)}${esc(r.home_team.name)}</div><div class="tm">${crest(r.away_team)}${esc(r.away_team.name)}</div></div>
    <div class="s">${r.score.h} - ${r.score.a}</div>
    ${c ? `<div class="tag">${mark(c.pick_ok, "ทาย " + pickTh[c.pick])}${mark(c.ou_ok, "สูง/ต่ำ")}${mark(c.btts_ok, "BTTS")}</div>` : ""}
  </div>`;
}

function renderLive() {
  $("live").innerHTML = D.live.length
    ? `<div class="live">${D.live.map((l) => `<div><span>${l.minute ? l.minute + "′ " : ""}${esc(l.home_team.name)} - ${esc(l.away_team.name)}</span><b>${l.score.h}-${l.score.a}</b></div>`).join("")}</div>`
    : "";
}

async function pollLive() {
  if (!LIVE_URL) return;
  try {
    const j = await (await fetch(LIVE_URL)).json();
    if (!j.failed) { D.live = j.live; renderLive(); }
  } catch (e) {}
}

function renderModel() {
  const s = D.stats || {};
  if (!s.sample) return `<div class="empty">ระบบเริ่มเก็บคำทำนายก่อนเตะแล้ว<br>เมื่อมีผลจริงออก ความแม่นจะแสดงที่นี่</div>`;
  const card = (n, t, d) => `<div class="card"><div class="big">${pct(n)}</div><b>${t}</b><p>${d}</p></div>`;
  return card(s.pick, "ทายผลชนะ-เสมอ-แพ้ถูก", "ทายด้านที่โมเดลให้ความน่าจะเป็นสูงสุด") +
    card(s.ou25, "ทายสูง/ต่ำ 2.5 ถูก", "นับว่าสูง ถ้าโมเดลให้สูง ≥ 50%") +
    card(s.btts, "ทายทั้งสองทีมยิงได้ถูก", "นับว่าใช่ ถ้าโมเดลให้ ≥ 50%") +
    `<p class="empty">คำนวณจาก ${s.sample} คู่ที่บันทึกคำทำนายไว้ก่อนเตะ ยิ่งมีคู่มาก ตัวเลขยิ่งน่าเชื่อถือ</p>`;
}

function render() {
  const isFix = st.tab === "fixtures";
  $("tools").hidden = st.tab === "model";
  $("quick").style.display = isFix ? "flex" : "none";
  $("sort").style.display = isFix ? "" : "none";
  let html = "";
  if (st.tab === "model") html = renderModel();
  else {
    const list = filterBy(sourceList());
    const flat = isFix && st.sort !== "time";
    if (!list.length) html = `<div class="empty">ไม่พบคู่ตามเงื่อนไข ลองกด "ทุกลีก" หรือล้างตัวกรอง</div>`;
    else if (flat) html = list.map((m) => fixture(m, true)).join("");
    else html = Object.entries(list.reduce((g, m) => ((g[m.league_name + "|" + dmy(m.utcDate)] ||= []).push(m), g), {}))
      .map(([k, ms]) => {
        const [lg, d] = k.split("|");
        return `<div class="group">${esc(lg)} · ${d}</div>${ms.map((m) => (isFix ? fixture(m) : result(m))).join("")}`;
      }).join("");
  }
  $("list").innerHTML = html;
}

function buildFilters() {
  const src = sourceList();
  const days = [...new Set(src.map((m) => dayKey(m.utcDate)))].sort();
  if (st.tab === "results") days.reverse();
  const today = dayKey(new Date().toISOString());
  $("days").innerHTML = [["all", "ทุกวัน"], ...days.map((d) => [d, d === today ? "วันนี้" : dmy(d + "T12:00:00Z")])]
    .map(([v, t]) => `<button data-d="${v}" class="${st.day === v ? "on" : ""}">${t}</button>`).join("");

  const map = new Map();
  src.forEach((m) => { const e = map.get(m.league_name) || { n: 0, emb: m.league_emblem || "" }; e.n++; map.set(m.league_name, e); });
  const act = activeLeagues(src);
  $("leagues").innerHTML = `<button data-l="" class="${act.size ? "" : "on"}">ทุกลีก</button>` +
    [...map].sort((a, b) => b[1].n - a[1].n).map(([n, e]) =>
      `<button data-l="${esc(n)}" class="${act.has(n) ? "on" : ""}">${e.emb ? `<img src="${esc(e.emb)}" alt="" onerror="this.remove()">` : ""}${esc(n)} <small>${e.n}</small></button>`).join("");

  $("quick").innerHTML = Object.entries(QUICK)
    .map(([k, [t]]) => `<button data-k="${k}" class="${st.quick === k ? "on" : ""}">${t}</button>`).join("");
}

$("tabs").onclick = (e) => {
  const b = e.target.closest("button"); if (!b) return;
  st.tab = b.dataset.tab; st.day = "all"; st.quick = "";
  document.querySelectorAll(".tabs button").forEach((x) => x.classList.toggle("on", x === b));
  buildFilters(); render();
};
$("days").onclick = (e) => { const b = e.target.closest("button"); if (b) { st.day = b.dataset.d; buildFilters(); render(); } };
$("leagues").onclick = (e) => {
  const b = e.target.closest("button"); if (!b) return;
  const l = b.dataset.l;
  if (!l) st.leagues.clear(); else st.leagues.has(l) ? st.leagues.delete(l) : st.leagues.add(l);
  store.set("lg", [...st.leagues]);
  buildFilters(); render();
};
$("quick").onclick = (e) => { const b = e.target.closest("button"); if (b) { st.quick = st.quick === b.dataset.k ? "" : b.dataset.k; buildFilters(); render(); } };
$("sort").onchange = (e) => { st.sort = e.target.value; render(); };
$("q").oninput = (e) => { st.q = e.target.value; render(); };

(async () => {
  try {
    const r = await fetch("data/predictions.json?t=" + Date.now());
    if (!r.ok) throw 0;
    D = Object.assign(D, await r.json());
    $("stamp").textContent = `อัปเดต ${dmy(D.last_updated)} ${hhmm(D.last_updated)} น. · ${D.total_matches} คู่ข้างหน้า`;
    renderLive(); buildFilters(); render();
    pollLive(); setInterval(pollLive, 60000);
  } catch (e) {
    $("stamp").textContent = "ยังไม่มีข้อมูล";
    $("list").innerHTML = `<div class="empty">ยังไม่พบ data/predictions.json ให้สั่งรัน GitHub Actions ก่อน</div>`;
  }
})();
