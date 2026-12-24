#!/usr/bin/env node
// Builds the images in assets/ from live GitHub data so the profile README
// stays current. The daily workflow (.github/workflows/update-stats.yml) runs
// it; to run it by hand:
//
//   PROFILE_TOKEN=<token> node scripts/build.mjs
//
// PROFILE_TOKEN has to belong to the profile owner, because GitHub shows the
// languages of private repos only to their owner. No dependencies: Node 20+.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const OUT = join(ROOT, "assets");
const LOGIN = "baskittisak";
const TOKEN = process.env.PROFILE_TOKEN;

const PROFILE = {
  name: "Kittisak Srathong",
  nickname: "Bas",
  role: "Senior Full-stack Developer",
  company: "BorntoDev",
  city: "Bangkok",
  website: "basbubie.com",
  focus: ["System Design", "Cloud & DevOps", "Teaching & Mentoring"],
};

// The same skills, in the same order, as the resume.
const STACK = [
  ["Languages", ["JavaScript", "TypeScript", "HTML", "CSS", "SQL"]],
  ["Frontend", ["React.js", "Next.js", "Angular", "React Native", "Ant Design", "MUI"]],
  ["Backend & CMS", ["Node.js", "Express.js", "NestJS", "WordPress"]],
  ["Databases", ["PostgreSQL", "MySQL", "MongoDB"]],
  ["Cloud & DevOps", ["AWS", "Docker", "GitHub", "Bitbucket", "CI/CD"]],
  ["Testing & API Tools", ["k6", "Postman", "Apidog", "Swagger"]],
];

/* ----------------------------------------------------------- GitHub data */
async function gql(query, variables = {}) {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `bearer ${TOKEN}`,
      "Content-Type": "application/json",
      "User-Agent": "profile-readme-stats",
    },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json();
  if (!res.ok || json.errors) throw new Error(JSON.stringify(json.errors || json));
  return json.data;
}

const CALENDAR = "contributionCalendar { totalContributions weeks { contributionDays { contributionCount date weekday } } }";

async function loadData() {
  const base = await gql(
    `query($login: String!) { viewer { login } user(login: $login) { createdAt contributionsCollection { ${CALENDAR} } } }`,
    { login: LOGIN }
  );
  if (base.viewer.login !== LOGIN)
    throw new Error(`PROFILE_TOKEN belongs to ${base.viewer.login}, not ${LOGIN}`);

  const since = Number(base.user.createdAt.slice(0, 4));
  const thisYear = new Date().getUTCFullYear();
  const years = [];
  for (let y = since; y <= thisYear; y++) years.push(y);
  const perYear = (
    await gql(
      `query($login: String!) { user(login: $login) { ${years
        .map((y) => `y${y}: contributionsCollection(from: "${y}-01-01T00:00:00Z", to: "${y}-12-31T23:59:59Z") { ${CALENDAR} }`)
        .join(" ")} } }`,
      { login: LOGIN }
    )
  ).user;

  // Most used languages: code size across the repos the owner has, private
  // ones included, which is what github-readme-stats measures too.
  // This repo is left out: its script would only count itself as JavaScript.
  const size = {}, color = {};
  let privateRepos = 0, after = null;
  do {
    const { viewer } = await gql(
      `query($after: String) { viewer { repositories(ownerAffiliations: OWNER, isFork: false, first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { nameWithOwner isPrivate languages(first: 20, orderBy: { field: SIZE, direction: DESC }) { edges { size node { name color } } } }
      } } }`,
      { after }
    );
    for (const repo of viewer.repositories.nodes) {
      if (repo.nameWithOwner === `${LOGIN}/${LOGIN}`) continue;
      if (repo.isPrivate) privateRepos++;
      for (const e of repo.languages.edges) {
        size[e.node.name] = (size[e.node.name] || 0) + e.size;
        color[e.node.name] = e.node.color;
      }
    }
    after = viewer.repositories.pageInfo.hasNextPage ? viewer.repositories.pageInfo.endCursor : null;
  } while (after);

  // Every repo behind these numbers is private. A token that sees none of them
  // would publish a language card built from nothing, so stop and keep the last
  // good images up instead.
  if (privateRepos === 0)
    throw new Error(
      `PROFILE_TOKEN sees none of ${LOGIN}'s private repos: use a classic token with the repo scope`
    );

  return { since, thisYear, lastYear: base.user.contributionsCollection.contributionCalendar, perYear, size, color };
}

/* ----------------------------------------------------------------- stats */
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const nf = (n) => n.toLocaleString("en-US");
const parts = (iso) => { const [y, m, d] = iso.split("-").map(Number); return { y, m, d }; };
const fmtDay = (iso) => { const { y, m, d } = parts(iso); return `${MON[m - 1]} ${d}, ${y}`; };
const fmtRange = (a, b) => {
  const A = parts(a), B = parts(b);
  return A.y === B.y ? `${MON[A.m - 1]} ${A.d} - ${MON[B.m - 1]} ${B.d}, ${B.y}` : `${fmtDay(a)} - ${fmtDay(b)}`;
};

function longestStreak(days) {
  let best = { n: 0 }, run = 0, start = null;
  for (const d of days) {
    if (d.contributionCount > 0) {
      if (!run) start = d.date;
      run++;
      if (run > best.n) best = { n: run, start, end: d.date };
    } else run = 0;
  }
  return best;
}

// Today only counts once it has a contribution, so an empty today does not
// break the streak yet.
function currentStreak(days) {
  let i = days.length - 1;
  if (days[i].contributionCount === 0) i--;
  let n = 0, start = days[i].date;
  const end = days[i].date;
  for (; i >= 0 && days[i].contributionCount > 0; i--) { n++; start = days[i].date; }
  return { n, start, end };
}

function computeStats(data) {
  const lastDays = data.lastYear.weeks.flatMap((w) => w.contributionDays);
  const allDays = Object.values(data.perYear)
    .flatMap((y) => y.contributionCalendar.weeks.flatMap((w) => w.contributionDays))
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  const total = Object.values(data.size).reduce((a, b) => a + b, 0) || 1;
  const languages = Object.entries(data.size)
    .map(([name, s]) => ({ name, color: data.color[name] || "#9eb5cb", pct: (s / total) * 100 }))
    .sort((a, b) => b.pct - a.pct)
    .filter((l) => l.pct >= 0.5)
    .slice(0, 6);
  return {
    since: data.since,
    thisYear: data.thisYear,
    thisYearTotal: data.perYear[`y${data.thisYear}`].contributionCalendar.totalContributions,
    lastYearTotal: data.lastYear.totalContributions,
    allTime: Object.values(data.perYear).reduce((s, y) => s + y.contributionCalendar.totalContributions, 0),
    active: lastDays.filter((d) => d.contributionCount > 0).length,
    days: lastDays.length,
    busiest: lastDays.reduce((a, b) => (b.contributionCount > a.contributionCount ? b : a)),
    current: currentStreak(lastDays),
    longest: longestStreak(allDays),
    weeks: data.lastYear.weeks.map((w) => ({
      start: w.contributionDays[0].date,
      n: w.contributionDays.reduce((s, d) => s + d.contributionCount, 0),
    })),
    languages,
  };
}

/* ------------------------------------------------------------- drawing */
// The site's palette: four brand colors and shades derived from them.
const PAL = {
  light: {
    bg: "#fafafa", strong: "#e9eef3", fg: "#323b4c", body: "#424b5b", muted: "#565f6e", faint: "#6b7482",
    border: "#e1e7ee", accent: "#9eb5cb", accentInk: "#5b6d82", tintStrong: "rgba(158,181,203,0.34)",
  },
  dark: {
    bg: "#262e3c", strong: "#3b4557", fg: "#fafafa", body: "#dbe3ea", muted: "#b3c0cf", faint: "#9dabbb",
    border: "#3c4657", accent: "#9eb5cb", accentInk: "#a8bed1", tintStrong: "rgba(158,181,203,0.30)",
  },
};
const THEMES = ["light", "dark"];
const SLATE = "#323b4c";
const MONO = "ui-monospace,SFMono-Regular,'SF Mono',Menlo,Consolas,'Liberation Mono',monospace";

// Prompt, embedded in every SVG: an <img> can't load web fonts.
const FONT = Object.fromEntries(
  [400, 500, 600].map((w) => [w, readFileSync(join(ROOT, `fonts/prompt-${w}.woff2`)).toString("base64")])
);
const fontCss = (weights) =>
  weights.map((w) => `@font-face{font-family:'Prompt';font-weight:${w};src:url(data:font/woff2;base64,${FONT[w]}) format('woff2')}`).join("");
// Advance widths of Prompt per 1000 units, for laying out text without a browser.
const METRICS = JSON.parse(readFileSync(join(ROOT, "fonts/metrics.json"), "utf8"));
const measure = (text, w, size) => ([...text].reduce((a, ch) => a + (METRICS[w][ch] ?? 600), 0) * size) / 1000;

const r = (n) => Math.round(n * 10) / 10;
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const svg = (w, h, inner, { fonts = [], css = "" } = {}) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" fill="none">` +
  `<style>${fontCss(fonts)}text{font-family:'Prompt',sans-serif}${css}</style>${inner}</svg>`;
// halo: a stroke in the card colour painted under the glyphs, so a label stays
// readable where the day's data happens to run a line through it.
const T = (x, y, s, { w = 400, size = 20, fill, anchor, style, halo } = {}) =>
  `<text x="${r(x)}" y="${r(y)}" font-weight="${w}" font-size="${size}" fill="${fill}"${anchor ? ` text-anchor="${anchor}"` : ""}` +
  `${halo ? ` stroke="${halo}" stroke-width="7" stroke-linejoin="round" paint-order="stroke"` : ""}${style ? ` style="${style}"` : ""}>${esc(s)}</text>`;
const panel = (x, w, H, p) =>
  `<rect x="${x + 1}" y="1" width="${w - 2}" height="${H - 2}" rx="18" fill="${p.bg}" stroke="${p.border}" stroke-width="2"/>`;
const REDUCED = `@media (prefers-reduced-motion:reduce){*{animation:none!important}}`;
const SHOW = `@keyframes show{from{opacity:0}to{opacity:1}}`;

/* terminal: types a short introduction, then waits with a blinking cursor */
function terminal(theme) {
  const catPad = Math.max(...STACK.map(([c]) => c.length)) + 2;
  const lines = [
    { cmd: "whoami" },
    { out: `${PROFILE.name} (${PROFILE.nickname})`, strong: true },
    { out: `${PROFILE.role} at ${PROFILE.company}, ${PROFILE.city}` },
    { gap: true },
    { cmd: "cat focus.txt" },
    { out: PROFILE.focus.join(", ") },
    { gap: true },
    { cmd: "ls stack/" },
    ...STACK.map(([cat, items]) => ({ out: items.join("  "), cat })),
    { gap: true },
    { cmd: `open https://${PROFILE.website}` },
    { cursor: true },
  ];
  const term = theme === "light"
    ? { body: "#323b4c", bar: "#2b3442", line: "#3c4657", stroke: "#323b4c" }
    : { body: "#262e3c", bar: "#2b3442", line: "#3c4657", stroke: "#3c4657" };
  const W = 1200, barH = 52, lh = 38, size = 22, padX = 40;
  let y = barH + 52, t = 0.5, inner = "";
  lines.forEach((l, i) => {
    if (l.gap) { y += 16; return; }
    if (l.cmd) {
      const n = l.cmd.length, dur = n * 0.055;
      inner += `<text x="${padX}" y="${y}" class="m" fill="#9eb5cb" style="animation:show .01s ${r(t)}s both">$</text>`;
      inner += `<text x="${padX + 28}" y="${y}" class="m" fill="#fafafa" style="animation:type ${r(dur)}s steps(${n},end) ${r(t + 0.15)}s both">${esc(l.cmd)}</text>`;
      t += 0.15 + dur + 0.3;
    } else if (l.out) {
      const body = l.cat ? `<tspan fill="#9dabbb">${esc(l.cat.padEnd(catPad))}</tspan>${esc(l.out)}` : esc(l.out);
      inner += `<text x="${padX}" y="${y}" class="m" fill="${l.strong ? "#fafafa" : "#dbe3ea"}"${l.strong ? ' font-weight="600"' : ""} style="animation:show .2s ease ${r(t)}s both">${body}</text>`;
      t += 0.12;
      if (!lines[i + 1]?.out) t += 0.45;
    } else if (l.cursor) {
      t += 0.4;
      inner += `<text x="${padX}" y="${y}" class="m" fill="#9eb5cb" style="animation:show .01s ${r(t)}s both">$</text>`;
      inner += `<rect x="${padX + 28}" y="${y - size * 0.82}" width="${size * 0.6}" height="${size * 1.05}" fill="#9eb5cb" style="animation:show .01s ${r(t)}s both, blink 1.1s steps(1) ${r(t)}s infinite"/>`;
    }
    y += lh;
  });
  const H = y - lh + 44;
  const frame =
    `<rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="16" fill="${term.body}" stroke="${term.stroke}" stroke-width="2"/>` +
    `<path d="M1 ${barH}V17a16 16 0 0 1 16-16h${W - 34}a16 16 0 0 1 16 16v${barH - 17}z" fill="${term.bar}"/>` +
    `<line x1="1" y1="${barH}" x2="${W - 1}" y2="${barH}" stroke="${term.line}" stroke-width="2"/>` +
    ["#9eb5cb", "#d5dee6", "#6b7482"].map((c, i) => `<circle cx="${30 + i * 24}" cy="${barH / 2}" r="7" fill="${c}"/>`).join("") +
    `<text x="${W / 2}" y="${barH / 2 + 6}" class="m" font-size="17" fill="#9dabbb" text-anchor="middle">bas@basbubie: ~</text>`;
  const css =
    `.m{font-family:${MONO};font-size:${size}px;white-space:pre}` +
    `@keyframes type{from{clip-path:inset(0 100% 0 0)}to{clip-path:inset(0 0 0 0)}}` +
    `${SHOW}@keyframes blink{50%{opacity:0}}${REDUCED}`;
  return svg(W, H, frame + inner, { css });
}

/* badges: one SVG each, so each one is its own link */
const BADGE_ICONS = {
  site: `<circle cx="9" cy="9" r="7.2" stroke="currentColor" stroke-width="1.6"/><ellipse cx="9" cy="9" rx="3.2" ry="7.2" stroke="currentColor" stroke-width="1.6"/><path d="M2 9h14" stroke="currentColor" stroke-width="1.6"/>`,
  linkedin: `<rect x="1" y="1" width="16" height="16" rx="3.5" fill="currentColor"/><text x="9" y="13.4" font-size="11" font-weight="600" fill="${SLATE}" text-anchor="middle">in</text>`,
  resume: `<path d="M4 1.8h6.5L14 5.3v10.9H4z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M6.8 9h4.4M6.8 12h4.4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>`,
};
function badge(iconKey, label) {
  const h = 34, size = 15, w = Math.ceil(14 + 18 + 9 + measure(label, 500, size) + 16);
  const inner =
    `<rect width="${w}" height="${h}" rx="${h / 2}" fill="${SLATE}"/>` +
    `<g transform="translate(14 8)" color="#fafafa">${BADGE_ICONS[iconKey]}</g>` +
    T(14 + 18 + 9, h / 2 + size * 0.36, label, { w: 500, size, fill: "#fafafa" });
  return svg(w, h, inner, { fonts: [500, 600] });
}

/* most used languages: one stacked bar with a legend underneath */
function languages(s, theme) {
  const p = PAL[theme], W = 1200, H = 196, list = s.languages;
  let out = panel(0, W, H, p);
  out += T(40, 62, "Most used languages", { w: 600, size: 26, fill: p.fg });
  out += T(W - 40, 62, "My own repos, by code size", { w: 400, size: 16, fill: p.faint, anchor: "end" });
  const x0 = 40, x1 = W - 40, by = 90, bh = 20, total = list.reduce((a, l) => a + l.pct, 0) || 1;
  let x = x0, bars = "";
  list.forEach((l, i) => {
    const w = ((x1 - x0) * l.pct) / total;
    bars += `<rect x="${r(x)}" y="${by}" width="${r(w)}" height="${bh}" fill="${l.color}"/>`;
    if (i > 0) bars += `<rect x="${r(x - 1.5)}" y="${by}" width="3" height="${bh}" fill="${p.bg}"/>`;
    x += w;
  });
  out += `<clipPath id="bar"><rect x="${x0}" y="${by}" width="${x1 - x0}" height="${bh}" rx="${bh / 2}"/></clipPath>`;
  out += `<g clip-path="url(#bar)"><g class="rv">${bars}</g></g>`;
  let lx = x0;
  list.forEach((l, i) => {
    const pct = `${l.pct.toFixed(1)}%`, nw = measure(l.name, 500, 17);
    out +=
      `<g style="animation:show .4s ease ${r(0.5 + i * 0.12)}s both">` +
      `<circle cx="${r(lx + 7)}" cy="${by + 64}" r="7" fill="${l.color}"/>` +
      T(lx + 22, by + 70, l.name, { w: 500, size: 17, fill: p.body }) +
      T(lx + 22 + nw + 8, by + 70, pct, { w: 400, size: 16, fill: p.faint }) +
      `</g>`;
    lx += 22 + nw + 8 + measure(pct, 400, 16) + 40;
  });
  const css =
    `.rv{animation:rv 1.3s cubic-bezier(.45,.05,.3,1) .3s both}` +
    `@keyframes rv{from{clip-path:inset(0 100% 0 0)}to{clip-path:inset(0 0 0 0)}}${SHOW}${REDUCED}`;
  return svg(W, H, out, { fonts: [400, 500, 600], css });
}

/* GitHub stats (left) and streaks (right) */
function stats(s, theme) {
  const p = PAL[theme], W = 1200, H = 300, cw = 590;
  let out = panel(0, cw, H, p) + panel(610, cw, H, p);

  out += T(34, 58, "GitHub stats", { w: 600, size: 24, fill: p.fg });
  const rows = [
    [`Contributions in ${s.thisYear}`, nf(s.thisYearTotal)],
    ["All-time contributions", nf(s.allTime)],
    ["Busiest day", String(s.busiest.contributionCount)],
    ["On GitHub since", String(s.since)],
  ];
  rows.forEach(([label, value], i) => {
    const y = 112 + i * 44;
    out += `<rect x="36" y="${y - 11}" width="9" height="9" rx="2.5" fill="${p.accent}"/>`;
    out += T(58, y, label, { w: 400, size: 18, fill: p.muted });
    out += T(cw - 218, y, value, { w: 600, size: 19, fill: p.fg, anchor: "end" });
  });
  const cx = cw - 110, cy = 160, R = 66, C = r(2 * Math.PI * R), frac = s.active / s.days;
  out += `<circle cx="${cx}" cy="${cy}" r="${R}" stroke="${p.strong}" stroke-width="12"/>`;
  out += `<circle cx="${cx}" cy="${cy}" r="${R}" stroke="${p.accentInk}" stroke-width="12" stroke-linecap="round" transform="rotate(-90 ${cx} ${cy})" style="stroke-dasharray:${r(frac * C)} 1000;animation:ring 1.6s cubic-bezier(.3,.7,.2,1) .4s both"/>`;
  out += T(cx, cy + 6, String(s.active), { w: 600, size: 36, fill: p.fg, anchor: "middle" });
  out += T(cx, cy + 32, "active days", { w: 400, size: 15, fill: p.faint, anchor: "middle" });
  out += T(cx, cy + R + 40, "in the last year", { w: 400, size: 14, fill: p.faint, anchor: "middle" });

  const x = 610, col = cw / 3, c1 = x + col / 2, c2 = x + col * 1.5, c3 = x + col * 2.5;
  for (const k of [1, 2])
    out += `<line x1="${r(x + col * k)}" y1="50" x2="${r(x + col * k)}" y2="${H - 50}" stroke="${p.border}" stroke-width="2"/>`;
  const side = (at, value, label, sub) =>
    T(at, 150, value, { w: 600, size: 36, fill: p.fg, anchor: "middle" }) +
    T(at, 214, label, { w: 500, size: 16, fill: p.body, anchor: "middle" }) +
    T(at, 242, sub, { w: 400, size: 13.5, fill: p.faint, anchor: "middle" });
  out += side(c1, nf(s.allTime), "Total contributions", `Since ${s.since}`);
  out += side(c3, String(s.longest.n), "Longest streak", s.longest.n ? fmtRange(s.longest.start, s.longest.end) : "");
  const ry = 138;
  out += `<circle cx="${r(c2)}" cy="${ry}" r="48" stroke="${p.accent}" stroke-width="8"/>`;
  out += `<circle cx="${r(c2)}" cy="${ry - 48}" r="15" fill="${p.bg}"/>`;
  out += `<path transform="translate(${r(c2)} ${ry - 47})" d="M0-13c5 6 9 9.5 9 15a9 9 0 0 1-18 0c0-4 2.5-6.5 4.5-8.5.3 2.6 1.6 4 3 4.6C-1.6 4.8-2.2-5.5 0-13z" fill="${p.accentInk}"/>`;
  out += T(c2, ry + 13, String(s.current.n), { w: 600, size: 36, fill: p.fg, anchor: "middle" });
  out += T(c2, 214, "Current streak", { w: 600, size: 16, fill: p.accentInk, anchor: "middle" });
  out += T(c2, 242, s.current.n ? fmtRange(s.current.start, s.current.end).replace(/, \d+$/, "") : "", { w: 400, size: 13.5, fill: p.faint, anchor: "middle" });

  const css = `@keyframes ring{from{stroke-dasharray:0 1000}}${REDUCED}`;
  return svg(W, H, out, { fonts: [400, 500, 600], css });
}

/* contribution activity: weekly totals as a line that draws itself */
function activity(s, theme) {
  const p = PAL[theme], weeks = s.weeks;
  const peakI = weeks.reduce((bi, w, i) => (w.n > weeks[bi].n ? i : bi), 0);
  const top = Math.max(50, Math.ceil(weeks[peakI].n / 50) * 50);
  const W = 1200, H = 430, x0 = 92, x1 = 1150, y0 = 132, y1 = 352;
  const X = (i) => x0 + (i * (x1 - x0)) / (weeks.length - 1);
  const Y = (n) => y1 - (n / top) * (y1 - y0);
  const P = weeks.map((w, i) => [X(i), Y(w.n)]);
  // Monotone cubic (Fritsch-Carlson), so the curve never dips below zero.
  const hx = X(1) - X(0), m = [];
  for (let i = 0; i < P.length - 1; i++) m.push((P[i + 1][1] - P[i][1]) / hx);
  const t = P.map((_, i) => (i === 0 ? m[0] : i === P.length - 1 ? m[i - 1] : m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2));
  for (let i = 0; i < m.length; i++) {
    if (m[i] === 0) { t[i] = t[i + 1] = 0; continue; }
    const a = t[i] / m[i], b = t[i + 1] / m[i], s2 = a * a + b * b;
    if (s2 > 9) { const k = 3 / Math.sqrt(s2); t[i] = k * a * m[i]; t[i + 1] = k * b * m[i]; }
  }
  let d = `M${r(P[0][0])} ${r(P[0][1])}`;
  for (let i = 0; i < P.length - 1; i++)
    d += `C${r(P[i][0] + hx / 3)} ${r(P[i][1] + (t[i] * hx) / 3)} ${r(P[i + 1][0] - hx / 3)} ${r(P[i + 1][1] - (t[i + 1] * hx) / 3)} ${r(P[i + 1][0])} ${r(P[i + 1][1])}`;
  const area = `${d}L${r(P.at(-1)[0])} ${y1}L${r(P[0][0])} ${y1}Z`;

  let out = panel(0, W, H, p);
  out += T(40, 66, "Contribution activity", { w: 600, size: 28, fill: p.fg });
  out += T(W - 40, 66, `${nf(s.lastYearTotal)} in the last year`, { w: 500, size: 18, fill: p.faint, anchor: "end" });
  for (const g of [0, top / 2, top]) {
    out += `<line x1="${x0}" y1="${r(Y(g))}" x2="${x1}" y2="${r(Y(g))}" stroke="${p.border}" stroke-width="1.5"/>`;
    out += T(x0 - 16, Y(g) + 5, String(g), { w: 400, size: 14, fill: p.faint, anchor: "end" });
  }
  let lastM = -1;
  weeks.forEach((w, i) => {
    const mm = parts(w.start).m;
    if (mm !== lastM && i > 1 && i < weeks.length - 2) out += T(X(i), y1 + 32, MON[mm - 1], { w: 400, size: 14, fill: p.faint, anchor: "middle" });
    lastM = mm;
  });
  const drawAt = 0.3, drawDur = 2.6;
  out += `<path d="${area}" fill="${p.tintStrong}" style="animation:show .9s ease ${drawAt + drawDur - 0.6}s both"/>`;
  out += `<path d="${d}" pathLength="1" fill="none" stroke="${p.accentInk}" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" style="stroke-dasharray:1;animation:draw ${drawDur}s cubic-bezier(.45,.05,.3,1) ${drawAt}s both"/>`;
  const [px, py] = P[peakI], peakLabel = `Busiest week, ${weeks[peakI].n}`, pw = measure(peakLabel, 500, 16);
  const plx = Math.min(Math.max(px, x0 + pw / 2), x1 - pw / 2);
  out += `<g style="animation:show .4s ease ${r(drawAt + drawDur * 0.9)}s both"><circle cx="${r(px)}" cy="${r(py)}" r="6" fill="${p.accentInk}"/>` +
    T(plx, py - 18, peakLabel, { w: 500, size: 16, fill: p.body, anchor: "middle", halo: p.bg }) + `</g>`;
  const [ex, ey] = P.at(-1), endAt = r(drawAt + drawDur);
  out += `<circle class="ping" cx="${r(ex)}" cy="${r(ey)}" r="6" fill="none" stroke="${p.accentInk}" stroke-width="2.5" style="animation:ping 2.2s ease-out ${endAt}s infinite"/>`;
  out += `<circle cx="${r(ex)}" cy="${r(ey)}" r="6" fill="${p.accentInk}" style="animation:show .3s ease ${endAt}s both"/>`;
  out += T(ex, ey - 18, "This week", { w: 500, size: 15, fill: p.faint, anchor: "end", halo: p.bg, style: `animation:show .4s ease ${endAt}s both` });
  const css =
    `@keyframes draw{from{stroke-dashoffset:1}to{stroke-dashoffset:0}}${SHOW}` +
    `.ping{transform-box:fill-box;transform-origin:center;opacity:0}` +
    `@keyframes ping{0%{transform:scale(1);opacity:.8}100%{transform:scale(3.4);opacity:0}}${REDUCED}`;
  return svg(W, H, out, { fonts: [400, 500, 600], css });
}

/* ------------------------------------------------------------------ main */
if (!TOKEN) {
  console.error("PROFILE_TOKEN is not set.");
  process.exit(1);
}
const s = computeStats(await loadData());
if (s.languages.length === 0) throw new Error("No language data in any of the repos PROFILE_TOKEN can see");
const files = {
  "badge-site.svg": badge("site", PROFILE.website),
  "badge-linkedin.svg": badge("linkedin", "LinkedIn"),
  "badge-resume.svg": badge("resume", "Resume"),
};
for (const theme of THEMES) {
  files[`terminal-${theme}.svg`] = terminal(theme);
  files[`langs-${theme}.svg`] = languages(s, theme);
  files[`stats-${theme}.svg`] = stats(s, theme);
  files[`pulse-${theme}.svg`] = activity(s, theme);
}
mkdirSync(OUT, { recursive: true });
for (const [name, content] of Object.entries(files)) writeFileSync(join(OUT, name), content + "\n");
console.log(
  `${s.lastYearTotal} contributions in the last year, ${s.allTime} all time, ` +
    `streak ${s.current.n} (longest ${s.longest.n}), languages: ` +
    s.languages.map((l) => `${l.name} ${l.pct.toFixed(1)}%`).join(", ")
);
