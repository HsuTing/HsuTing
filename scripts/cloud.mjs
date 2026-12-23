// Lays out the tech-stack word cloud and writes it as light and dark SVGs.
// Text width is estimated, not measured: an SVG shown as an image cannot load a font, so the
// monospace stack keeps every glyph near 0.6em and the estimate is padded to cover the spread.
import { mkdir, writeFile } from "node:fs/promises";

const W = 840;
const H = 380;
const MARGIN = 12;
const PAD = 1;
const CHAR = 0.62;

// Size follows the skills matrix: the main stack largest, then Expert, Proficient, Familiar,
// and tools that only appear inside a project smallest.
const words = [
  ["TypeScript", 56, "lang"], ["JavaScript", 44, "lang"], ["Rust", 24, "lang"], ["SQL", 24, "lang"],
  ["Python", 17, "lang"], ["PHP", 17, "lang"], ["Bash", 12, "lang"],

  ["React", 56, "fe"], ["Next.js", 44, "fe"], ["Relay", 32, "fe"], ["Apollo Client", 32, "fe"],
  ["SSR", 32, "fe"], ["Webpack", 32, "fe"], ["Babel", 32, "fe"], ["Redux", 24, "fe"],
  ["Storybook", 24, "fe"], ["Tailwind CSS", 17, "fe"], ["i18next", 17, "fe"], ["Ant Design", 17, "fe"],
  ["React Router", 12, "fe"], ["Material Design Lite", 12, "fe"], ["Radium", 12, "fe"],
  ["Code splitting", 12, "fe"],

  ["GraphQL", 56, "be"], ["Node.js", 44, "be"], ["Koa", 32, "be"], ["Express", 32, "be"],
  ["PostgreSQL", 24, "be"], ["Sequelize", 24, "be"], ["WordPress", 17, "be"], ["Nunjucks", 12, "be"],
  ["SQLite", 12, "be"],

  ["NixOS", 24, "dv"], ["Docker", 24, "dv"], ["GitHub Actions", 24, "dv"], ["AWS", 24, "dv"],
  ["Tailscale", 17, "dv"], ["CircleCI", 17, "dv"], ["PM2", 17, "dv"], ["Nix flakes", 17, "dv"],
  ["nix-darwin", 17, "dv"], ["home-manager", 17, "dv"], ["Herdr", 17, "dv"], ["Docker Compose", 12, "dv"],
  ["code-server", 12, "dv"], ["NixOS-WSL", 12, "dv"], ["Docker Sandboxes", 12, "dv"],

  ["Yarn workspaces", 24, "tq"], ["Lerna", 24, "tq"], ["ESLint", 24, "tq"], ["Prettier", 24, "tq"],
  ["Jest", 24, "tq"], ["Flow", 24, "tq"], ["Rust workspaces", 17, "tq"], ["lint-staged", 17, "tq"],
  ["flow-typed", 17, "tq"], ["Yeoman", 12, "tq"], ["npm", 12, "tq"],

  ["D3", 24, "vz"], ["Chart.js", 24, "vz"], ["Mapbox", 17, "vz"], ["GeoJSON", 12, "vz"],
];

const palettes = {
  light: {
    bg: "#f6f8fa", border: "#d0d7de",
    lang: "#0969da", fe: "#8250df", be: "#1a7f37", dv: "#bc4c00", tq: "#bf3989", vz: "#1b7c83",
  },
  dark: {
    bg: "#161b22", border: "#30363d",
    lang: "#4493f8", fe: "#ab7df8", be: "#3fb950", dv: "#f0883e", tq: "#db61a2", vz: "#39c5cf",
  },
};

// Seeded so a rerun reproduces the same picture instead of reshuffling the committed SVGs.
function rng(seed) {
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
}

const overlaps = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;

function layout() {
  const rand = rng(42);
  const placed = [];
  const skipped = [];
  const e = (W - 2 * MARGIN) / (H - 2 * MARGIN);
  const find = (text, size, cat, vertical, cx, cy) => {
    const long = text.length * size * CHAR + PAD * 2;
    const thick = size * 1.05 + PAD * 2;
    const w = vertical ? thick : long;
    const h = vertical ? long : thick;
    for (let t = 0; t < H; t += Math.min(0.1, 1 / (t + 1))) {
      const x = cx + e * t * Math.cos(t);
      const y = cy + t * Math.sin(t);
      const box = { l: x - w / 2, r: x + w / 2, t: y - h / 2, b: y + h / 2 };
      if (box.l < MARGIN || box.r > W - MARGIN || box.t < MARGIN || box.b > H - MARGIN) continue;
      if (placed.some((p) => overlaps(p.box, box))) continue;
      return { text, size, cat, vertical, x, y, box };
    }
    return null;
  };
  for (const [text, size, cat] of [...words].sort((a, b) => b[1] - a[1])) {
    const vertical = size <= 24 && rand() < 0.35;
    const cx = W / 2 + (rand() - 0.5) * 40;
    const cy = H / 2 + (rand() - 0.5) * 20;
    // Late, small words only find room in leftover gaps, which often suit the other orientation.
    const spot = find(text, size, cat, vertical, cx, cy) ?? (size <= 24 ? find(text, size, cat, !vertical, cx, cy) : null);
    if (spot) placed.push(spot);
    else skipped.push(text);
  }
  return { placed, skipped };
}

const escape = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

function svg(placed, p) {
  const items = placed
    .map(({ text, size, cat, vertical, x, y }) => {
      const weight = size >= 32 ? 700 : size >= 24 ? 600 : 400;
      const pos = vertical
        ? `transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(-90)"`
        : `x="${x.toFixed(1)}" y="${y.toFixed(1)}"`;
      return `    <text fill="${p[cat]}" ${pos} font-size="${size}" font-weight="${weight}">${escape(text)}</text>`;
    })
    .join("\n");
  const title = escape(`Tech stack: ${placed.map(({ text }) => text).join(", ")}`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="title">
  <title id="title">${title}</title>
  <rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" rx="12" fill="${p.bg}" stroke="${p.border}"/>
  <g font-family='ui-monospace,SFMono-Regular,"SF Mono",Menlo,Consolas,"Liberation Mono",monospace' text-anchor="middle" dominant-baseline="central">
${items}
  </g>
</svg>
`;
}

const { placed, skipped } = layout();
if (skipped.length) console.warn(`Did not fit, left out: ${skipped.join(", ")}`);
await mkdir("assets", { recursive: true });
for (const [name, palette] of Object.entries(palettes)) {
  await writeFile(`assets/cloud-${name}.svg`, svg(placed, palette));
}
console.log(`Placed ${placed.length} of ${words.length} words.`);
