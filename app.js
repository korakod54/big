const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const TZ = "Asia/Bangkok";
const dayKey = (iso) => new Date(iso).toLocaleDateString("en-CA", { timeZone: TZ });
const hhmm = (iso) => new Date(iso).toLocaleTimeString("th-TH", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });
const dmy = (iso) => new Date(iso).toLocaleDateString("th-TH", { timeZone: TZ, weekday: "short", day: "numeric", month: "short" });
const FALLBACK = "assets/default-crest.svg";

let D = { matches: [], results: [], live: [], stats: {} };
let st = { tab: "fixtures", day: "all", league: "all", q: "", hot: false };

const crest = (t) => `<img src="${esc(t.crest || FALLBACK)}" alt="" loading="lazy" onerror="this.onerror=null;this.src='${FALLBACK}'">`;
const bar = (parts) => `<div class="bar">${parts.map(([w, c]) => `<i style="width:${w}%;background:${c}"></i>`).join("")}</div>`;
const dm = (iso) => new Date(iso).toLocaleDateString("th-TH", { timeZone: TZ, day: "numeric", month: "short" });
const dots = (f) => `<div class="dots">${(f || []).slice().reverse().map((r) => `<span class="dot ${r}">${{ W: "ช", D: "ส", L: "พ" }[r]}</span>`).join("") || "–"}</div>`;
const hrow = (r) => `<div class="hr"><span class="dt">${dm(r.date)}</span><span>${esc(r.home)}</span><b>${r.hs}-${r.as}</b><span class="t2">${esc(r.away)}</span></div>`;
const nxt = (n) => (n ? `<div class="hr"><span class="dt">${dm(n.date)}</span><span>${esc(n.home)}</span><b>vs</b><span class="t2">${esc(n.away)}</span></div>` : `<div class="hr"><span class="dt">–</span></div>`);
const pos = (s) => (s.pos ? `อันดับ ${s.pos} · ${s.pts} แต้ม` : "");
function detailHtml(m) {
  const d = m.detail; if (!d) return "";
  const h2 = d.h2h;
  return `<div class="sec">อันดับและฟอร์ม 5 นัดล่าสุด (ขวาสุด = ล่าสุด)</div>
    <div class="vs2"><div><b>${esc(m.home_team.name)}</b><span>${pos(d.home)}</span>${dots(d.home.form)}</div>
    <div><b>${esc(m.away_team.name)}</b><span>${pos(d.away)}</span>${dots(d.away.form)}</div></div>
    <div class="sec">${esc(m.home_team.name)} · เหย้าล่าสุด</div>${d.home.last.map(hrow).join("") || "–"}
    <div class="sec">${esc(m.away_team.name)} · เยือนล่าสุด</div>${d.away.last.map(hrow).join("") || "–"}
    <div class="sec">เจอกัน 5 ครั้งหลังสุด (${esc(m.home_team.name)} ชนะ ${h2.hw} · เสมอ ${h2.d} · แพ้ ${h2.aw})</div>${h2.rows.map(hrow).join("") || "–"}
    <div class="sec">นัดถัดไป</div>${nxt(d.home.next)}${nxt(d.away.next)}
    ${d.venue ? `<div class="sec">สนาม: ${esc(d.venue)}</div>` : ""}`;
}
const pct = (n) => (n == null ? "–" : n + "%");

function filterBy(list) {
  const q = st.q.trim().toLowerCase();
  return list.filter((m) =>
    (st.league === "all" || m.league_name === st.league) &&
    (!q || (m.home_team.name + " " + m.away_team.name).toLowerCase().includes(q)) &&
    (st.day === "all" || dayKey(m.utcDate) === st.day) &&
    (st.tab !== "fixtures" || !st.hot || m.prediction.max_confidence >= 55));
}

function groupBy(list, label) {
  const g = {};
  list.forEach((m) => (g[label(m)] ||= []).push(m));
  return Object.entries(g);
}

function krow(label, a, b) {
  return `<div class="k"><b><span>${label}</span><em>${a}%${b != null ? " / " + b + "%" : ""}</em></b></div>`;
}

function fixture(m) {
  const p = m.prediction, w = p.win_probs;
  const lead = w.home >= w.away ? ["เจ้าบ้าน", w.home] : ["เยือน", w.away];
  const ou = p.over_under_25;
  return `<details class="m"><summary>
    <div class="time">${hhmm(m.utcDate)}${m.detail && m.detail.matchday ? `<small>นัดที่ ${m.detail.matchday}</small>` : ""}</div>
    <div><div class="tm">${crest(m.home_team)}${esc(m.home_team.name)}</div><div class="tm">${crest(m.away_team)}${esc(m.away_team.name)}</div></div>
    <div class="pr">${lead[1]}%<span>${lead[0]}ชนะ</span></div>
    ${bar([[w.home, "var(--pitch)"], [w.draw, "var(--draw)"], [w.away, "var(--away)"]])}
  </summary>
  <div class="d">
    <div class="k"><b><span>เจ้าบ้าน / เสมอ / เยือน</span><em>${w.home} / ${w.draw} / ${w.away}</em></b></div>
    <div class="k"><b><span>สูง 2.5 / ต่ำ 2.5</span><em>${ou.over} / ${ou.under}</em></b>${bar([[ou.over, "var(--pitch)"], [ou.under, "var(--away)"]])}</div>
    <div class="k"><b><span>สูง 1.5</span><em>${p.over_under_15.over}%</em></b></div>
    <div class="k"><b><span>สูง 3.5</span><em>${p.over_under_35.over}%</em></b></div>
    <div class="k"><b><span>ทั้งสองทีมยิงได้</span><em>${p.btts.yes}%</em></b></div>
    <div class="k"><b><span>ประตูคาดการณ์ (xG)</span><em>${p.xg_home} - ${p.xg_away}</em></b></div>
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

const LIVE_URL = "https://live.football-analysis.workers.dev/"; // ← ใส่ URL ของ Worker เช่น "https://live.ชื่อคุณ.workers.dev" (เว้นว่าง = ไม่ใช้สกอร์สด)

function renderLive() {
  $("live").innerHTML = D.live.length
    ? `<div class="live">${D.live.map((l) => `<div><span>${l.minute ? l.minute + "′ " : ""}${esc(l.home_team.name)} - ${esc(l.away_team.name)}</span><b>${l.score.h}-${l.score.a}</b></div>`).join("")}</div>`
    : "";
}

async function pollLive() {
  if (!LIVE_URL) return;
  try {
    const r = await fetch(LIVE_URL);
    const j = await r.json();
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
  const tools = $("tools");
  tools.hidden = st.tab === "model";
  document.querySelector(".pick").style.display = st.tab === "fixtures" ? "flex" : "none";
  let html = "";
  if (st.tab === "model") html = renderModel();
  else {
    const src = st.tab === "fixtures" ? D.matches : D.results;
    const list = filterBy(src);
    if (!list.length) html = `<div class="empty">ไม่พบคู่ตามเงื่อนไข ลองเลือก "ทั้งหมด" หรือปิดตัวกรอง</div>`;
    else html = groupBy(list, (m) => m.league_name + "|" + dmy(m.utcDate)).map(([k, ms]) => {
      const [lg, d] = k.split("|");
      return `<div class="group">${esc(lg)} · ${d}</div>${ms.map(st.tab === "fixtures" ? fixture : result).join("")}`;
    }).join("");
  }
  $("list").innerHTML = html;
}

function buildFilters() {
  const src = st.tab === "results" ? D.results : D.matches;
  const days = [...new Set(src.map((m) => dayKey(m.utcDate)))].sort();
  if (st.tab === "results") days.reverse();
  const today = dayKey(new Date().toISOString());
  const name = (d) => (d === today ? "วันนี้" : dmy(d + "T12:00:00Z"));
  $("days").innerHTML = [["all", "ทั้งหมด"], ...days.map((d) => [d, name(d)])]
    .map(([v, t]) => `<button data-d="${v}" class="${st.day === v ? "on" : ""}">${t}</button>`).join("");
  const leagues = [...new Set(src.map((m) => m.league_name))].sort();
  $("lg").innerHTML = `<option value="all">ทุกลีก</option>` + leagues.map((l) => `<option ${st.league === l ? "selected" : ""}>${esc(l)}</option>`).join("");
}

$("tabs").onclick = (e) => {
  const b = e.target.closest("button"); if (!b) return;
  st.tab = b.dataset.tab; st.day = "all"; st.league = "all";
  document.querySelectorAll(".tabs button").forEach((x) => x.classList.toggle("on", x === b));
  buildFilters(); render();
};
$("days").onclick = (e) => { const b = e.target.closest("button"); if (b) { st.day = b.dataset.d; buildFilters(); render(); } };
$("lg").onchange = (e) => { st.league = e.target.value; render(); };
$("q").oninput = (e) => { st.q = e.target.value; render(); };
$("hot").onchange = (e) => { st.hot = e.target.checked; render(); };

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
