let allMatches = [];
let selectedLeague = "ALL";
let highConfidenceOnly = false;

const grid = document.getElementById("matches-grid");
const filtersContainer = document.getElementById("league-filters");
const updatedBadge = document.getElementById("last-updated");
const highConfToggle = document.getElementById("high-conf-toggle");

function formatThaiTime(isoString) {
  const date = new Date(isoString);
  return new Intl.DateTimeFormat("th-TH", {
    timeZone: "Asia/Bangkok",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date) + " น.";
}

function renderFilters() {
  const leagues = ["ALL", ...new Set(allMatches.map((m) => m.league_name))];
  filtersContainer.innerHTML = leagues
    .map(
      (lg) => `
      <button class="filter-btn ${lg === selectedLeague ? "active" : ""}" data-league="${lg}">
        ${lg === "ALL" ? "ทุกลีก" : lg}
      </button>`
    )
    .join("");

  filtersContainer.querySelectorAll(".filter-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      selectedLeague = btn.dataset.league;
      renderFilters();
      renderMatches();
    });
  });
}

function renderMatches() {
  const filtered = allMatches.filter((m) => {
    const matchLeague = selectedLeague === "ALL" || m.league_name === selectedLeague;
    const matchConf = !highConfidenceOnly || m.prediction.max_confidence >= 65;
    return matchLeague && matchConf;
  });

  if (filtered.length === 0) {
    grid.innerHTML = `<div class="empty-state">ไม่พบคู่แข่งขันตามเงื่อนไขที่เลือก</div>`;
    return;
  }

  grid.innerHTML = filtered
    .map((m) => {
      const p = m.prediction;
      const wp = p.win_probs;
      const ou = p.over_under_25;
      const scoresHtml = p.top_scores
        .map((s) => `<div class="score-pill"><strong>${s.score}</strong><span>${s.pct}%</span></div>`)
        .join("");

      return `
      <article class="card">
        <div class="card-meta">
          <span>${m.league_name}</span>
          <span>${formatThaiTime(m.utcDate)}</span>
        </div>

        <div class="teams-row">
          <div class="team">
            <img src="${m.home_team.crest || 'assets/default-crest.svg'}" alt="${m.home_team.name}" onerror="this.onerror=null;this.src='assets/default-crest.svg';" />
            <span class="team-name">${m.home_team.name}</span>
          </div>
          <span class="vs">VS</span>
          <div class="team">
            <img src="${m.away_team.crest || 'assets/default-crest.svg'}" alt="${m.away_team.name}" onerror="this.onerror=null;this.src='assets/default-crest.svg';" />
            <span class="team-name">${m.away_team.name}</span>
          </div>
        </div>

        <div class="stat-block">
          <div class="stat-header">
            <span>เจ้าบ้าน ${wp.home}%</span>
            <span>เสมอ ${wp.draw}%</span>
            <span>เยือน ${wp.away}%</span>
          </div>
          <div class="bar">
            <div class="seg-home" style="width:${wp.home}%"></div>
            <div class="seg-draw" style="width:${wp.draw}%"></div>
            <div class="seg-away" style="width:${wp.away}%"></div>
          </div>
        </div>

        <div class="stat-block">
          <div class="stat-header">
            <span>สูง 2.5 (${ou.over}%)</span>
            <span>BTTS ทั้งคู่ยิงได้: ${p.btts.yes}%</span>
            <span>ต่ำ 2.5 (${ou.under}%)</span>
          </div>
          <div class="bar">
            <div class="seg-over" style="width:${ou.over}%"></div>
            <div class="seg-under" style="width:${ou.under}%"></div>
          </div>
        </div>

        <div class="scores-row">${scoresHtml}</div>
      </article>`;
    })
    .join("");
}

async function init() {
  try {
    const resp = await fetch("data/predictions.json?t=" + Date.now());
    if (!resp.ok) throw new Error("ไม่พบไฟล์ข้อมูล");
    const data = await resp.json();

    updatedBadge.textContent = `อัปเดตล่าสุด: ${formatThaiTime(data.last_updated)} (${data.total_matches} คู่)`;
    allMatches = data.matches || [];
    renderFilters();
    renderMatches();
  } catch (err) {
    updatedBadge.textContent = "ยังไม่มีข้อมูลคาดการณ์";
    grid.innerHTML = `<div class="empty-state">กรุณาสั่งรัน GitHub Actions เพื่อสร้างไฟล์ <code>data/predictions.json</code> ก่อนใช้งาน</div>`;
  }
}

highConfToggle.addEventListener("change", (e) => {
  highConfidenceOnly = e.target.checked;
  renderMatches();
});

init();

