// Builds the tech-stack word cloud from public GitHub activity and writes it as light and dark SVGs.
// Text width is estimated, not measured: an SVG shown as an image cannot load a font, so the
// monospace stack keeps every glyph near 0.6em and the estimate is padded to cover the spread.
import { mkdir, writeFile } from "node:fs/promises";

const token = process.env.GITHUB_TOKEN;
const login = process.env.PROFILE_LOGIN ?? "HsuTing";
const orgs = (process.env.PROFILE_ORGS ?? "mikojs").split(",").filter(Boolean);
if (!token) throw new Error("GITHUB_TOKEN is required");
const owners = new Set([login, ...orgs].map((o) => o.toLowerCase()));

const HALF_LIFE = 2;
const UPSTREAM_WEIGHT = 0.3;
const TYPE_WEIGHT = { language: 1, framework: 1, library: 0.6, tool: 0.3 };
const MAX_WORDS = 50;
const MIN_SIZE = 12;
const MAX_SIZE = 56;

const W = 840;
const H = 380;
const MARGIN = 12;
const PAD = 1;
const CHAR = 0.62;

// Only terms listed here can appear: dependency manifests hold hundreds of packages, and
// without a vocabulary the cloud would fill with plugin and helper names.
const TERMS = {
  TypeScript: ["language", "lang"], JavaScript: ["language", "lang"], Rust: ["language", "lang"],
  Nix: ["language", "lang"], Bash: ["language", "lang"], Python: ["language", "lang"], SQL: ["language", "lang"],
  PHP: ["language", "lang"], Go: ["language", "lang"], Lua: ["language", "lang"],

  React: ["framework", "fe"], "Next.js": ["framework", "fe"], Relay: ["framework", "fe"],
  "Apollo Client": ["framework", "fe"], Redux: ["library", "fe"], Radium: ["library", "fe"],
  "React Router": ["library", "fe"], "Tailwind CSS": ["library", "fe"], i18next: ["library", "fe"],
  "Ant Design": ["library", "fe"], "Material Design Lite": ["library", "fe"], Storybook: ["tool", "fe"],

  // A runtime sits under almost every JavaScript repo, so it weighs as a library, not a framework.
  "Node.js": ["library", "be"], GraphQL: ["framework", "be"], Koa: ["framework", "be"], Express: ["framework", "be"],
  Sequelize: ["library", "be"], PostgreSQL: ["library", "be"], SQLite: ["library", "be"],
  Nunjucks: ["library", "be"], Tokio: ["library", "be"], Serde: ["library", "be"],
  axum: ["framework", "be"], reqwest: ["library", "be"], clap: ["library", "be"],

  "Nix flakes": ["library", "dv"], NixOS: ["library", "dv"], Docker: ["tool", "dv"], "Docker Compose": ["tool", "dv"],
  "GitHub Actions": ["tool", "dv"], CircleCI: ["tool", "dv"], PM2: ["tool", "dv"],

  Webpack: ["tool", "tq"], Babel: ["tool", "tq"], ESLint: ["tool", "tq"], Prettier: ["tool", "tq"],
  Jest: ["tool", "tq"], Flow: ["tool", "tq"], Lerna: ["tool", "tq"], "lint-staged": ["tool", "tq"],
  Yeoman: ["tool", "tq"], npm: ["tool", "tq"], "Yarn workspaces": ["tool", "tq"], "Rust workspaces": ["tool", "tq"],

  D3: ["library", "vz"], "Chart.js": ["library", "vz"], Mapbox: ["library", "vz"],
};

const LANGUAGES = {
  TypeScript: "TypeScript", JavaScript: "JavaScript", Rust: "Rust", Nix: "Nix", Shell: "Bash",
  Python: "Python", PHP: "PHP", Go: "Go", Lua: "Lua",
  SQL: "SQL", PLpgSQL: "SQL", TSQL: "SQL", PLSQL: "SQL",
};

const NPM = {
  react: "React", "react-dom": "React", next: "Next.js",
  "relay-runtime": "Relay", "react-relay": "Relay", "babel-plugin-relay": "Relay",
  "@apollo/client": "Apollo Client", "apollo-client": "Apollo Client", "react-apollo": "Apollo Client",
  "apollo-boost": "Apollo Client", redux: "Redux", "react-redux": "Redux", radium: "Radium",
  "react-router": "React Router", "react-router-dom": "React Router", tailwindcss: "Tailwind CSS",
  i18next: "i18next", "react-i18next": "i18next", antd: "Ant Design",
  "material-design-lite": "Material Design Lite", storybook: "Storybook",
  graphql: "GraphQL", "graphql-tag": "GraphQL", koa: "Koa", express: "Express",
  sequelize: "Sequelize", pg: "PostgreSQL", sqlite3: "SQLite", "better-sqlite3": "SQLite",
  nunjucks: "Nunjucks", pm2: "PM2", webpack: "Webpack", "@babel/core": "Babel", "babel-core": "Babel",
  eslint: "ESLint", prettier: "Prettier", jest: "Jest", "flow-bin": "Flow", lerna: "Lerna",
  "lint-staged": "lint-staged", "yeoman-generator": "Yeoman", d3: "D3", "chart.js": "Chart.js",
  "mapbox-gl": "Mapbox",
};
const NPM_PREFIX = [["@storybook/", "Storybook"], ["apollo-server", "GraphQL"]];

const CRATES = { tokio: "Tokio", serde: "Serde", axum: "axum", reqwest: "reqwest", clap: "clap" };

// Upstream repos are counted by what they are, not by their own manifests, which describe the
// project's tooling rather than what the user builds with.
const UPSTREAM = [
  ["relay", "Relay"], ["apollo", "Apollo Client"], ["flow", "Flow"], ["babel", "Babel"],
  ["next.js", "Next.js"], ["lerna", "Lerna"], ["jest", "Jest"], ["webpack", "Webpack"],
  ["graphql", "GraphQL"], ["koa", "Koa"], ["express", "Express"], ["eslint", "ESLint"],
  ["prettier", "Prettier"], ["react", "React"],
];

async function graphql(query, variables) {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { authorization: `bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  const body = await res.json();
  if (!res.ok || body.errors) throw new Error(JSON.stringify(body.errors ?? body));
  return body.data;
}

async function fetchContributions() {
  const { user } = await graphql(`query($login: String!) { user(login: $login) { createdAt } }`, { login });
  const first = new Date(user.createdAt).getUTCFullYear();
  const now = new Date().getUTCFullYear();
  const rows = [];
  for (let year = first; year <= now; year++) {
    const { user } = await graphql(
      `query($login: String!, $from: DateTime!, $to: DateTime!) {
        user(login: $login) {
          contributionsCollection(from: $from, to: $to) {
            commitContributionsByRepository(maxRepositories: 100) {
              repository { nameWithOwner isFork isPrivate } contributions { totalCount }
            }
            pullRequestContributionsByRepository(maxRepositories: 100) {
              repository { nameWithOwner isFork isPrivate } contributions { totalCount }
            }
          }
        }
      }`,
      { login, from: `${year}-01-01T00:00:00Z`, to: `${year}-12-31T23:59:59Z` },
    );
    const c = user.contributionsCollection;
    // A token that can see private repositories would otherwise leak their stack onto a public page.
    const keep = ({ repository: r }) => !r.isPrivate && !r.isFork;
    for (const { repository, contributions } of c.commitContributionsByRepository.filter(keep)) {
      const own = owners.has(repository.nameWithOwner.split("/")[0].toLowerCase());
      if (own) rows.push({ year, repo: repository.nameWithOwner, own, count: contributions.totalCount });
    }
    for (const { repository, contributions } of c.pullRequestContributionsByRepository.filter(keep)) {
      const own = owners.has(repository.nameWithOwner.split("/")[0].toLowerCase());
      if (!own) rows.push({ year, repo: repository.nameWithOwner, own, count: contributions.totalCount });
    }
  }
  return { rows, now };
}

function npmTerms(text, terms) {
  let pkg;
  try {
    pkg = JSON.parse(text);
  } catch {
    return;
  }
  terms.set("Node.js", 1);
  if (pkg.name && pkg.version && !pkg.private) terms.set("npm", 1);
  if (pkg.workspaces) terms.set("Yarn workspaces", 1);
  const deps = { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies };
  for (const name of Object.keys(deps)) {
    const term = NPM[name] ?? NPM_PREFIX.find(([prefix]) => name.startsWith(prefix))?.[1];
    if (term) terms.set(term, 1);
  }
}

function cargoTerms(text, terms) {
  if (/^\[workspace\]/m.test(text)) terms.set("Rust workspaces", 1);
  let inDeps = false;
  for (const line of text.split("\n")) {
    if (line.startsWith("[")) inDeps = /^\[(workspace\.)?(dev-|build-)?dependencies\]/.test(line);
    else if (inDeps) {
      const term = CRATES[line.match(/^([A-Za-z0-9_-]+)\s*=/)?.[1]];
      if (term) terms.set(term, 1);
    }
  }
}

async function fetchRepoTerms(nameWithOwner) {
  const [owner, name] = nameWithOwner.split("/");
  const { repository: r } = await graphql(
    `query($owner: String!, $name: String!) {
      repository(owner: $owner, name: $name) {
        languages(first: 20) { totalSize edges { size node { name } } }
        pkg: object(expression: "HEAD:package.json") { ... on Blob { text } }
        cargo: object(expression: "HEAD:Cargo.toml") { ... on Blob { text } }
        flake: object(expression: "HEAD:flake.nix") { ... on Blob { text } }
        dockerfile: object(expression: "HEAD:Dockerfile") { __typename }
        compose: object(expression: "HEAD:docker-compose.yml") { __typename }
        workflows: object(expression: "HEAD:.github/workflows") { __typename }
        circleci: object(expression: "HEAD:.circleci") { __typename }
        packages: object(expression: "HEAD:packages") { ... on Tree { entries { name type } } }
      }
    }`,
    { owner, name },
  );
  const terms = new Map();
  const total = r.languages.totalSize || 1;
  for (const { size, node } of r.languages.edges) {
    const term = LANGUAGES[node.name];
    if (term) terms.set(term, (terms.get(term) ?? 0) + size / total);
  }
  if (r.pkg?.text) npmTerms(r.pkg.text, terms);
  if (r.cargo?.text) cargoTerms(r.cargo.text, terms);
  if (r.flake?.text) {
    terms.set("Nix flakes", 1);
    // One system configuration, not three skills: its building blocks all count as NixOS.
    if (/home-manager|nix-darwin|nixos-wsl|nixosConfigurations|nixosSystem/i.test(r.flake.text)) terms.set("NixOS", 1);
  }
  if (r.dockerfile) terms.set("Docker", 1);
  if (r.compose) terms.set("Docker Compose", 1);
  if (r.workflows) terms.set("GitHub Actions", 1);
  if (r.circleci) terms.set("CircleCI", 1);
  // Monorepos keep their real dependencies in each package, not in the root manifest.
  const dirs = (r.packages?.entries ?? []).filter((e) => e.type === "tree").slice(0, 50);
  if (dirs.length) {
    const fields = dirs
      .map((d, i) => `p${i}: object(expression: ${JSON.stringify(`HEAD:packages/${d.name}/package.json`)}) { ... on Blob { text } }`)
      .join("\n");
    const { repository } = await graphql(
      `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${fields} } }`,
      { owner, name },
    );
    for (const blob of Object.values(repository)) if (blob?.text) npmTerms(blob.text, terms);
  }
  return terms;
}

function upstreamTerms(nameWithOwner) {
  const name = nameWithOwner.split("/")[1].toLowerCase();
  const hit = UPSTREAM.find(([key]) => name.includes(key));
  return new Map(hit ? [[hit[1], 1]] : []);
}

async function score() {
  const { rows, now } = await fetchContributions();
  const repoTerms = new Map();
  for (const repo of new Set(rows.filter((r) => r.own).map((r) => r.repo))) {
    repoTerms.set(repo, await fetchRepoTerms(repo));
  }
  const scores = new Map();
  for (const { year, repo, own, count } of rows) {
    // log1p keeps one very busy repository from drowning out everything else.
    const weight = Math.log1p(count) * 0.5 ** ((now - year) / HALF_LIFE) * (own ? 1 : UPSTREAM_WEIGHT);
    const terms = own ? repoTerms.get(repo) : upstreamTerms(repo);
    for (const [term, presence] of terms) {
      const add = weight * presence * TYPE_WEIGHT[TERMS[term][0]];
      scores.set(term, (scores.get(term) ?? 0) + add);
    }
  }
  return [...scores.entries()].filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]).slice(0, MAX_WORDS);
}

// Linear in the score: a log scale let the long tail of tiny scores stretch the range, so most
// words came out near the maximum size and the biggest ones no longer fit.
function sizes(ranked) {
  const hi = ranked[0][1];
  return ranked.map(([text, s]) => [text, Math.round(MIN_SIZE + (s / hi) * (MAX_SIZE - MIN_SIZE)), TERMS[text][1]]);
}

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

// Seeded so a rerun with unchanged data reproduces the same picture instead of reshuffling it.
function rng(seed) {
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
}

const overlaps = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;

function layout(words) {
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
  for (const [text, size, cat] of words) {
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

const ranked = await score();
if (!ranked.length) throw new Error("No terms found; check the token and the vocabulary");
for (const [text, s] of ranked) console.log(`${s.toFixed(2).padStart(8)}  ${text}`);
const { placed, skipped } = layout(sizes(ranked));
if (skipped.length) console.warn(`Did not fit, left out: ${skipped.join(", ")}`);
await mkdir("assets", { recursive: true });
for (const [name, palette] of Object.entries(palettes)) {
  await writeFile(`assets/cloud-${name}.svg`, svg(placed, palette));
}
console.log(`Placed ${placed.length} of ${ranked.length} words.`);
