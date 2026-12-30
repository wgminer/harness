/**
 * Sample projects and canned turns for designing the Code view in the browser shell.
 * Nothing here reads the disk or calls a model.
 */
import type { CodeChange, CodeSession } from "./codeSession";

export interface CodeTurnStep {
  /** Shown as a tool row. Written as the finished sentence because sample tools have no contract label. */
  label: string;
  change?: CodeChange;
}

export interface CodeTurn {
  steps: CodeTurnStep[];
  reply: string;
}

export interface CodeProject {
  id: string;
  name: string;
  location: string;
  branch: string;
  files: string[];
  /** Files the preview can draw, by path. The revision counts finished sample turns. */
  pages: Record<string, (revision: number) => string>;
  /** Played in order, then repeated. */
  turns: CodeTurn[];
}

export const SAMPLE_INSTRUCTIONS = [
  { label: "Your rules", file: "CLAUDE.md" },
  { label: "Project rules", file: "AGENTS.md" },
];

export const SAMPLE_SKILLS = ["grill-me", "remove-ui-slop", "start-project", "write-technical-docs"];

const page = (css: string, body: string) =>
  `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>
*{box-sizing:border-box}body{margin:0;font:16px/1.5 system-ui,-apple-system,sans-serif;-webkit-font-smoothing:antialiased}
h1,h2,p{margin:0}a{color:inherit;text-decoration:none}svg{display:block;width:100%;height:auto}${css}</style>${body}</html>`;

const HARBOR = `<svg viewBox="0 0 800 500" role="img" aria-label="Harbor at dusk"><path fill="#f2b880" d="M0 0h800v500H0z"/><circle cx="560" cy="220" r="78" fill="#f7e3c4"/><path fill="#2f5d62" d="M0 290h800v210H0z"/><path fill="#1d3f45" d="M0 290l120-70 90 40 110-90 130 120zM620 290l90-60 90 40v20z"/><path fill="#f7e3c4" d="M500 320h120v5H500zM520 346h80v5h-80zM538 372h44v5h-44z"/><path fill="#14292e" d="M250 372h150l-24 34H276z"/><path fill="#f7e3c4" d="M322 262v100h-62zM332 282l50 80h-50z"/></svg>`;
const SIGNAL = `<svg viewBox="0 0 800 500" role="img" aria-label="Transit signal shapes"><path fill="#dfe5dc" d="M0 0h800v500H0z"/><path fill="#d1495b" d="M90 90h150v320H90z"/><circle cx="400" cy="250" r="110" fill="#00798c"/><path fill="#edae49" d="M560 410L635 90l75 320z"/><path fill="#1f2d2b" d="M90 420h620v8H90z"/></svg>`;
const FIELD = `<svg viewBox="0 0 800 500" role="img" aria-label="Field rows from above"><path fill="#6b8f5e" d="M0 0h800v500H0z"/><path fill="#86a873" d="M0 0h180L60 500H0zM300 0h120l-40 500H200zM540 0h120l60 500H520z"/><path fill="#c9b458" d="M660 0h140v500h-80z"/><path fill="#f3efe0" d="M430 0h26l-10 500h-40z"/></svg>`;

const PROJECTS = [
  { name: "Harbor", kind: "Ferry timetable", art: HARBOR },
  { name: "Signal", kind: "Transit icons", art: SIGNAL },
  { name: "Field", kind: "Farm planner", art: FIELD },
];

const PORTFOLIO_CSS = `body{background:#fbfbf9;color:#1b1f1e}header{display:flex;justify-content:space-between;align-items:center;padding:22px 28px}nav{display:flex;gap:20px;color:#5d6462}
.meta{display:flex;justify-content:space-between;gap:16px;padding:12px 28px 36px}.meta span{color:#5d6462}b{font-weight:600}`;
const PORTFOLIO_HEADER = `<header><b>Mara Lindqvist</b><nav><span>Work</span><span>About</span></nav></header>`;

const portfolioHome = (revision: number) =>
  revision % 2 === 0
    ? page(
        PORTFOLIO_CSS,
        PORTFOLIO_HEADER +
          PROJECTS.map((p) => `<section>${p.art}<div class="meta"><b>${p.name}</b><span>${p.kind}</span></div></section>`).join(""),
      )
    : page(
        `${PORTFOLIO_CSS}h1{font-size:clamp(34px,8vw,68px);line-height:1.02;letter-spacing:-.035em;font-weight:600;padding:44px 28px 40px;max-width:14ch}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:4px}.grid section:first-child{grid-column:1/-1}.grid .meta{padding:10px 28px 28px}
@media(max-width:480px){.grid .meta{flex-direction:column;gap:0;padding:10px 16px 24px}}`,
        `${PORTFOLIO_HEADER}<h1>Interfaces for getting places.</h1><div class="grid">${PROJECTS.map(
          (p) => `<section>${p.art}<div class="meta"><b>${p.name}</b><span>${p.kind}</span></div></section>`,
        ).join("")}</div>`,
      );

const portfolioAbout = () =>
  page(
    `${PORTFOLIO_CSS}main{padding:44px 28px;max-width:620px}h1{font-size:34px;line-height:1.15;letter-spacing:-.02em;font-weight:600;margin-bottom:20px}main p{margin-bottom:16px}`,
    `${PORTFOLIO_HEADER}<main><h1>I design tools people use while moving.</h1><p>Timetables, wayfinding, and the small screens in between.</p><p>Based in Gothenburg.</p></main>`,
  );

const artPage = (art: string) => () =>
  page("body{min-height:100vh;display:grid;place-items:center;background:#e9e9e6;padding:28px}", art);

const NIGHTS = [
  ["Mon", 6.4],
  ["Tue", 7.1],
  ["Wed", 5.8],
  ["Thu", 7.6],
  ["Fri", 6.9],
  ["Sat", 8.3],
  ["Sun", 7.9],
] as const;

const sleepChart = (revision: number) => {
  const goal = revision % 2 === 1;
  const bars = NIGHTS.map(([day, hours], i) => {
    const x = 20 + i * 80;
    const h = hours * 30;
    const fill = goal && hours < 7 ? "#c9d6d2" : "#1c6b5a";
    return `<rect x="${x}" y="${290 - h}" width="56" height="${h}" rx="4" fill="${fill}"/><text x="${x + 28}" y="${280 - h}" text-anchor="middle">${hours}</text><text x="${x + 28}" y="314" text-anchor="middle" fill="#5d6966">${day}</text>`;
  }).join("");
  const line = goal
    ? `<path d="M12 80H580" stroke="#1b2624" stroke-dasharray="4 5"/><text x="580" y="72" text-anchor="end">7 hour goal</text>`
    : "";
  return page(
    `body{background:#f3f7f5;color:#1b2624;min-height:100vh;padding:48px 32px}main{max-width:680px;margin:auto}h1{font-size:28px;line-height:1.2;letter-spacing:-.02em;font-weight:600}p{color:#5d6966;margin:6px 0 36px}text{font-size:14px;fill:currentColor}`,
    `<main><h1>${goal ? "Four nights reached 7 hours" : "Hours asleep this week"}</h1><p>December 21 to 27, average 7.1 hours</p><svg viewBox="0 0 600 324" role="img" aria-label="Hours asleep each night">${bars}${line}</svg></main>`,
  );
};

export const SAMPLE_PROJECTS: CodeProject[] = [
  {
    id: "portfolio",
    name: "portfolio",
    location: "~/Projects",
    branch: "main",
    files: [
      "AGENTS.md",
      "about.html",
      "fonts/README.md",
      "images/field.svg",
      "images/harbor.svg",
      "images/signal.svg",
      "index.html",
      "package.json",
      "scripts/build.js",
      "styles/base.css",
      "styles/home.css",
    ],
    pages: {
      "index.html": portfolioHome,
      "about.html": portfolioAbout,
      "images/field.svg": artPage(FIELD),
      "images/harbor.svg": artPage(HARBOR),
      "images/signal.svg": artPage(SIGNAL),
    },
    turns: [
      {
        steps: [
          { label: "Read index.html" },
          { label: "Edited styles/home.css", change: { path: "styles/home.css", added: 38, removed: 12 } },
          { label: "Edited index.html", change: { path: "index.html", added: 21, removed: 9 } },
        ],
        reply:
          "Sample reply. The home page now opens with a headline, Harbor runs full width, and Signal and Field sit side by side below it.",
      },
      {
        steps: [
          { label: "Read styles/home.css" },
          { label: "Edited index.html", change: { path: "index.html", added: 8, removed: 19 } },
        ],
        reply: "Sample reply. I took the headline out and went back to one full-width image per project.",
      },
    ],
  },
  {
    id: "sleep-log",
    name: "sleep-log",
    location: "~/Projects",
    branch: "main",
    files: ["AGENTS.md", "chart.html", "data/2026-11.csv", "data/2026-12.csv", "parse.js", "README.md"],
    pages: { "chart.html": sleepChart },
    turns: [
      {
        steps: [
          { label: "Read data/2026-12.csv" },
          { label: "Edited chart.html", change: { path: "chart.html", added: 17, removed: 4 } },
        ],
        reply: "Sample reply. The chart has a 7 hour goal line, and the nights that missed it are gray.",
      },
      {
        steps: [{ label: "Edited chart.html", change: { path: "chart.html", added: 4, removed: 17 } }],
        reply: "Sample reply. The goal line is gone and every night is the same color again.",
      },
    ],
  },
];

export function codeProject(id: string): CodeProject {
  return SAMPLE_PROJECTS.find((p) => p.id === id) ?? SAMPLE_PROJECTS[0];
}

/** Tool rows print the tool name with underscores as spaces, so a label survives the round trip. */
export function sampleToolCall(step: CodeTurnStep) {
  return { toolName: step.label.replace(/ /g, "_") };
}

const MINUTE = 60_000;

export function sampleSessions(now: number): CodeSession[] {
  const base = { draft: "", working: false, revision: 0 };
  return [
    {
      ...base,
      id: "code-portfolio",
      title: "Portfolio home page",
      createdAt: now - 4 * MINUTE,
      projectId: "portfolio",
      model: "claude-opus-5-5",
      messages: [
        {
          id: "code-portfolio-1",
          role: "user",
          content: "Rebuild the home page so the three projects lead it. Big images, very little text.",
          timestamp: now - 4 * MINUTE,
        },
        {
          id: "code-portfolio-2",
          role: "assistant",
          content:
            "The home page now opens straight onto Harbor, Signal, and Field, each at full width with its name and a two-word description. The intro paragraph moved to `about.html`.",
          model: "claude-opus-5-5",
          timestamp: now - 3 * MINUTE,
          toolCalls: ["Read index.html", "Edited index.html", "Edited about.html"].map((label) =>
            sampleToolCall({ label }),
          ),
        },
      ],
      changes: [
        { path: "index.html", added: 46, removed: 31 },
        { path: "about.html", added: 12, removed: 2 },
      ],
      tabs: ["index.html"],
      activeTab: "index.html",
    },
    {
      ...base,
      id: "code-sleep",
      title: "Weekly sleep chart",
      createdAt: now - 26 * MINUTE,
      projectId: "sleep-log",
      model: "gemini-pro-latest",
      messages: [
        {
          id: "code-sleep-1",
          role: "user",
          content: "Turn the December log into a chart of hours asleep for the last full week.",
          timestamp: now - 26 * MINUTE,
        },
        {
          id: "code-sleep-2",
          role: "assistant",
          content: "The chart is in `chart.html`. It covers December 21 to 27, and the average was 7.1 hours.",
          model: "gemini-pro-latest",
          timestamp: now - 25 * MINUTE,
          toolCalls: ["Read data/2026-12.csv", "Wrote parse.js", "Wrote chart.html"].map((label) =>
            sampleToolCall({ label }),
          ),
        },
      ],
      changes: [
        { path: "chart.html", added: 64, removed: 0 },
        { path: "parse.js", added: 28, removed: 0 },
      ],
      tabs: ["chart.html"],
      activeTab: "chart.html",
    },
  ];
}
