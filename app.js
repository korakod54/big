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
const PK_N = [3, 5, 10, 15, 20];
const PK_WIN = [["today", "วันนี้"], ["tomorrow", "พรุ่งนี้"], ["24h", "24 ชม."], ["48h", "48 ชม."], ["all", "ทั้งหมด"], ["custom", "กำหนดเอง"]];
const PK_MK = [["all", "ทุกตลาด"], ["1x2", "1X2"], ["ou", "สูง/ต่ำ 2.5"], ["btts", "ทั้งคู่ยิงได้"]];
const PK_MIN = [[0, "ไม่จำกัด"], [55, "≥ 55%"], [60, "≥ 60%"], [65, "≥ 65%"], [70, "≥ 70%"]];
const loc = (d) => new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
let pk = Object.assign({ n: 5, win: "24h", mk: "all", min: 0, low: false, from: loc(new Date()), to: loc(new Date(Date.now() + 864e5)) }, store.get("pk", {}));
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
const qual = (m) => (m.detail && m.detail.factors ? m.detail.factors.quality : "low");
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

function whyList(m) {
  const f = m.detail && m.detail.factors; if (!f) return [];
  const H = m.home_team.name, A = m.away_team.name, why = [];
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
  if (m.detail.injuries && f.missing && Math.abs(f.missing[0] - f.missing[1]) >= 2) why.push(`${f.missing[0] > f.missing[1] ? H : A} ขาดผู้เล่นมากกว่า`);
  return why;
}

function factorsHtml(m) {
  const f = m.detail && m.detail.factors;
  if (!f) return `<div class="q">ข้อมูลของลีกนี้ไม่พอวิเคราะห์หลายปัจจัย ใช้ค่าเฉลี่ยกลาง</div>`;
  const row = (l, a, b) => `<div class="fr"><span>${a}</span><em>${l}</em><span>${b}</span></div>`;
  const [fh, fa] = f.form, [r1, r2] = f.rest, why = whyList(m);
  const qtxt = { high: "ข้อมูลเพียงพอ", mid: "ข้อมูลพอใช้", low: "ข้อมูลน้อย ควรระวัง" }[f.quality];
  return `<div class="sec">ปัจจัยที่โมเดลใช้ (นอกจากประตู)</div>
    ${row("Elo", f.elo[0], f.elo[1])}${row("โจมตี (100 = เฉลี่ย)", f.attack[0], f.attack[1])}${row("ป้องกัน (100 = เฉลี่ย)", f.defense[0], f.defense[1])}
    ${row("ฟอร์ม (แต้ม)", `${fh[0]}/${fh[1] * 3}`, `${fa[0]}/${fa[1] * 3}`)}${row("พักมา (วัน)", r1 ?? "–", r2 ?? "–")}
    ${m.detail.injuries ? row("ขาดผู้เล่น (คน)", f.missing[0], f.missing[1]) : ""}
    <div class="why">${why.length ? why.map((w) => `<span>• ${esc(w)}</span>`).join("") : "<span>ทั้งสองทีมใกล้เคียงกันในแทบทุกปัจจัย</span>"}</div>
    <div class="q">${qtxt} · นับเฉพาะนัดในลีกเดียวกัน</div>`;
}

function injHtml(m) {
  const i = m.detail.injuries; if (!i) return "";
  const list = (arr) => arr.length
    ? arr.slice(0, 6).map((e) => `<div class="ij"><span>${esc(e.p)}</span><em class="${e.t === "out" ? "no" : ""}">${e.t === "out" ? "ไม่พร้อม" : "ไม่แน่ใจ"}${e.r ? " · " + esc(e.r) : ""}</em></div>`).join("")
    : `<div class="q">ไม่พบรายงาน</div>`;
  return `<div class="sec">ผู้เล่นบาดเจ็บ / ไม่พร้อม</div><div class="vs2"><div><b>${esc(m.home_team.name)}</b>${list(i.home)}</div><div><b>${esc(m.away_team.name)}</b>${list(i.away)}</div></div>`;
}

function detailHtml(m) {
  const d = m.detail; if (!d) return "";
  const h2 = d.h2h;
  return `${factorsHtml(m)}${injHtml(m)}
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

function pickWindow() {
  const now = Date.now(), t0 = dayKey(new Date().toISOString()), t1 = dayKey(new Date(now + 864e5).toISOString());
  const f = pk.from ? new Date(pk.from).getTime() : -Infinity, t = pk.to ? new Date(pk.to).getTime() : Infinity;
  const W = {
    today: (m, ts) => dayKey(m.utcDate) === t0, tomorrow: (m) => dayKey(m.utcDate) === t1,
    "24h": (m, ts) => ts <= now + 864e5, "48h": (m, ts) => ts <= now + 1728e5, all: () => true,
    custom: (m, ts) => ts >= f && ts <= t,
  };
  return W[pk.win];
}

function bestPick(m) {
  const p = m.prediction, w = p.win_probs, H = m.home_team.name, A = m.away_team.name, c = [];
  if (pk.mk === "all" || pk.mk === "1x2") {
    const [k, v] = Object.entries(w).sort((a, b) => b[1] - a[1])[0];
    c.push({ mk: "1X2", p: v, label: k === "home" ? `${H} ชนะ` : k === "away" ? `${A} ชนะ` : "เสมอ" });
  }
  if (pk.mk === "all" || pk.mk === "ou") {
    const o = p.over_under_25;
    c.push(o.over >= o.under ? { mk: "สูง/ต่ำ", p: o.over, label: "สูง 2.5 ประตู" } : { mk: "สูง/ต่ำ", p: o.under, label: "ต่ำ 2.5 ประตู" });
  }
  if (pk.mk === "all" || pk.mk === "btts") {
    const b = p.btts;
    c.push(b.yes >= b.no ? { mk: "BTTS", p: b.yes, label: "ทั้งสองทีมยิงได้" } : { mk: "BTTS", p: b.no, label: "มีอย่างน้อยหนึ่งทีมไม่ยิง" });
  }
  return c.sort((a, b) => b.p - a.p)[0];
}

function pickData() {
  const now = Date.now(), act = activeLeagues(D.matches), inWin = pickWindow();
  const all = D.matches.filter((m) => {
    const ts = new Date(m.utcDate).getTime();
    return ts > now && (!act.size || act.has(m.league_name)) && inWin(m, ts) && (pk.low || qual(m) !== "low");
  }).map((m) => ({ m, b: bestPick(m) })).filter((x) => x.b.p >= pk.min).sort((a, b) => b.b.p - a.b.p);
  return { all, top: all.slice(0, pk.n) };
}

function pickText(top) {
  const win = PK_WIN.find((w) => w[0] === pk.win)[1];
  return `คู่เด่น ${top.length} คู่ (${win}) จากโมเดลสถิติ\n` +
    top.map(({ m, b }, i) => `${i + 1}. ${m.home_team.name} vs ${m.away_team.name} (${dm(m.utcDate)} ${hhmm(m.utcDate)}) → ${b.label} ${b.p}%`).join("\n") +
    `\n*ความน่าจะเป็นจากสถิติ ไม่ใช่คำแนะนำเดิมพัน`;
}

function renderPicks() {
  const grp = (key, label, opts, cur) => `<div class="opt"><b>${label}</b><div class="chips">${opts.map(([v, t]) => `<button data-g="${key}" data-v="${v}" class="${String(cur) === String(v) ? "on" : ""}">${t}</button>`).join("")}</div></div>`;
  const { all, top } = pickData();
  const cards = top.map(({ m, b }, i) => {
    const why = whyList(m).slice(0, 2), inj = m.detail && m.detail.injuries;
    const miss = inj ? ` · ขาดผู้เล่น ${m.detail.factors.missing[0]}/${m.detail.factors.missing[1]}` : "";
    return `<div class="pk"><div class="rk">${i + 1}</div>
      <div><div class="pt">${esc(m.home_team.name)} - ${esc(m.away_team.name)}</div>
      <div class="pm">${esc(m.league_name)} · ${dm(m.utcDate)} ${hhmm(m.utcDate)} น.</div>
      <div class="pl"><b>${esc(b.label)}</b></div>
      ${why.length ? `<div class="pw">${why.map(esc).join(" · ")}${miss}</div>` : ""}</div>
      <div class="pp">${b.p}%<small>${b.mk}</small></div></div>`;
  }).join("");
  $("picks").innerHTML =
    grp("n", "จำนวนคู่", PK_N.map((n) => [n, n]), pk.n) +
    grp("win", "ช่วงเวลา", PK_WIN, pk.win) +
    (pk.win === "custom" ? `<div class="opt"><b>ตั้งแต่ - ถึง (เวลาในเครื่องคุณ)</b><div class="row"><input type="datetime-local" id="pkfrom" value="${esc(pk.from)}"><input type="datetime-local" id="pkto" value="${esc(pk.to)}"></div></div>` : "") +
    grp("mk", "ตลาด", PK_MK, pk.mk) +
    grp("min", "ความน่าจะเป็นขั้นต่ำ", PK_MIN, pk.min) +
    `<div class="opt"><div class="chips"><button data-g="low" data-v="${!pk.low}" class="${pk.low ? "on" : ""}">รวมคู่ที่ข้อมูลน้อย</button></div></div>` +
    (top.length
      ? `<div class="group">เรียงจากโอกาสสูงสุด · ${top.length}${all.length > top.length ? ` จาก ${all.length}` : ""} คู่</div>${cards}
         <div class="acts"><button id="pkcopy">คัดลอกเป็นข้อความ</button>${navigator.share ? `<button id="pkshare" class="alt">แชร์</button>` : ""}</div>`
      : `<div class="empty">ไม่มีคู่ที่ตรงเงื่อนไข ลองขยายช่วงเวลา ลดขั้นต่ำ หรือรวมคู่ที่ข้อมูลน้อย</div>`) +
    `<p class="note">ตลาดสูง/ต่ำและทั้งคู่ยิงได้มีแค่สองทางเลือก ตัวเลขจึงสูงกว่า 1X2 โดยธรรมชาติ ไม่ได้แปลว่าคุ้มกว่า โมเดลไม่รู้ราคาจริงจากเจ้ามือ และทุกตัวเลขเป็นความน่าจะเป็น ไม่ใช่การรับประกัน ดูความแม่นจริงได้ที่แท็บ "ความแม่น"</p>`;
}

function toast(t) {
  const el = $("toast"); el.textContent = t; el.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => (el.hidden = true), 1800);
}

async function copyText(txt) {
  try { await navigator.clipboard.writeText(txt); }
  catch (e) { const ta = document.createElement("textarea"); ta.value = txt; document.body.appendChild(ta); ta.select(); try { document.execCommand("copy"); } catch (x) {} ta.remove(); }
  toast("คัดลอกแล้ว");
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
  const isFix = st.tab === "fixtures", isPk = st.tab === "picks";
  $("tools").hidden = st.tab === "model";
  $("days").style.display = isPk ? "none" : "";
  $("rowq").style.display = isPk ? "none" : "";
  document.querySelector(".leg").style.display = isPk ? "none" : "";
  $("picks").hidden = !isPk; $("list").hidden = isPk;
  if (isPk) { renderPicks(); return; }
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
$("picks").onclick = (e) => {
  if (e.target.id === "pkcopy") return copyText(pickText(pickData().top));
  if (e.target.id === "pkshare") return navigator.share({ text: pickText(pickData().top) }).catch(() => {});
  const b = e.target.closest("button[data-g]"); if (!b) return;
  const g = b.dataset.g, v = b.dataset.v;
  pk[g] = g === "low" ? v === "true" : ["n", "min"].includes(g) ? Number(v) : v;
  store.set("pk", pk); renderPicks();
};
$("picks").onchange = (e) => {
  if (e.target.id === "pkfrom") pk.from = e.target.value;
  if (e.target.id === "pkto") pk.to = e.target.value;
  store.set("pk", pk); renderPicks();
};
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
