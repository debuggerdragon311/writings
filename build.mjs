#!/usr/bin/env node
// Static site generator. Reads content/*.md, writes dist/.
// node build.mjs         build once
// node build.mjs serve   build, watch and serve on localhost:8000

import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  watch,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { execSync } from "node:child_process";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const dist = join(root, "dist");

let site, origin, base, mdFiles;

const fail = (msg) => {
  throw new Error(msg);
};

const esc = (s) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const attr = (s) => esc(s).replace(/"/g, "&quot;");
const curly = (s) => s.replace(/(\w)'(\w)/g, "$1\u2019$2");
const noTicks = (s) => s.replace(/`/g, "");

const slugify = (s) =>
  noTicks(s)
    .toLowerCase()
    .replace(/['\u2019]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

const tagSlug = (s) =>
  s
    .toLowerCase()
    .replace(/\+/g, "p")
    .replace(/#/g, "sharp")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

const local = (url) =>
  url.startsWith("/") && !url.startsWith("//") ? base + url : url;

function readMd(path) {
  mdFiles++;
  return parseFront(readFileSync(path, "utf8"));
}

function parseFront(text) {
  text = text.replace(/\r/g, "");
  const meta = {};
  const m = text.match(/^---\n([\s\S]*?)\n---\n?/);
  if (m) {
    for (const line of m[1].split("\n")) {
      const kv = line.match(/^(\w+):\s*(.*)$/);
      if (kv) meta[kv[1]] = kv[2].replace(/^(["'])(.*)\1$/, "$2");
    }
    text = text.slice(m[0].length);
  }
  return { meta, body: text };
}

const set = (s) => new Set(s.split(" "));
const lang = (comment, kw, types = "", caps = false) => ({
  comment,
  kw: set(kw),
  types: set(types),
  caps,
});

const JS_KW =
  "const let var function return if else for while switch case break continue new class extends import export from default async await try catch throw true false null undefined typeof";

const LANGS = {
  zig: lang(
    "//",
    "const var fn pub return if else while for switch try catch defer errdefer break continue struct enum union error comptime inline orelse and or test unreachable undefined null true false anytype extern packed async await opaque",
    "u8 u16 u32 u64 u128 usize i8 i16 i32 i64 i128 isize f16 f32 f64 bool void type noreturn anyerror anyopaque c_int",
    true,
  ),
  c: lang(
    "//",
    "auto break case char const continue default do double else enum extern float for goto if inline int long register return short signed sizeof static struct switch typedef union unsigned void volatile while class namespace template typename new delete public private using true false nullptr bool",
  ),
  java: lang(
    "//",
    "abstract boolean break byte case catch char class const continue default do double else enum extends final finally float for if implements import instanceof int interface long new package private protected public return short static super switch this throw throws try void while var true false null record",
    "",
    true,
  ),
  rust: lang(
    "//",
    "as break const continue crate else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while async await dyn",
    "u8 u16 u32 u64 usize i8 i16 i32 i64 isize f32 f64 bool str",
    true,
  ),
  go: lang(
    "//",
    "break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var true false nil",
    "int int8 int16 int32 int64 uint uint8 uint16 uint32 uint64 string bool byte rune float32 float64 error",
  ),
  python: lang(
    "#",
    "and as assert break class continue def del elif else except finally for from global if import in is lambda None nonlocal not or pass raise return try while with yield True False async await self",
  ),
  bash: lang(
    "#",
    "if then else elif fi for while do done in case esac function return exit export",
  ),
  js: lang("//", JS_KW),
};

Object.assign(LANGS, {
  cpp: LANGS.c,
  rs: LANGS.rust,
  py: LANGS.python,
  sh: LANGS.bash,
  javascript: LANGS.js,
  ts: LANGS.js,
  mjs: LANGS.js,
});

const regexCache = {};
function tokenRegex(L) {
  if (regexCache[L.comment]) return regexCache[L.comment];
  const comment =
    L.comment === "//"
      ? String.raw`//[^\n]*|/\*[\s\S]*?\*/`
      : String.raw`#[^\n]*`;
  const parts = [
    `(?<comment>${comment})`,
    String.raw`(?<string>"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')`,
    String.raw`(?<number>\b\d[\w.]*)`,
    String.raw`(?<builtin>@\w+)`,
    String.raw`(?<call>[A-Za-z_]\w*(?=\s*\())`,
    String.raw`(?<word>[A-Za-z_]\w*)`,
    String.raw`(?<other>[\s\S])`,
  ];
  return (regexCache[L.comment] = new RegExp(parts.join("|"), "g"));
}

const span = (cls, text) => `<span class="${cls}">${esc(text)}</span>`;

function highlight(code, name) {
  const L = LANGS[name];
  if (!L) return esc(code);
  return code.replace(tokenRegex(L), (...args) => {
    const g = args.at(-1);
    if (g.comment) return span("c", g.comment);
    if (g.string) return span("s", g.string);
    if (g.number) return span("n", g.number);
    if (g.builtin) return span("b", g.builtin);
    const id = g.call || g.word;
    if (!id) return esc(g.other);
    if (L.kw.has(id)) return span("k", id);
    if (L.types.has(id) || (L.caps && /^[A-Z][a-z]/.test(id)))
      return span("t", id);
    return g.call ? span("f", id) : esc(id);
  });
}

function inline(text) {
  const codes = [];
  let s = esc(text).replace(/`([^`]+)`/g, (_, c) => {
    codes.push(c);
    return `\u0000${codes.length - 1}\u0000`;
  });
  s = curly(s)
    .replace(
      /!\[([^\]]*)\]\(([^)\s]+)\)/g,
      (_, alt, src) =>
        `<img src="${local(src)}" alt="${alt.replace(/"/g, "&quot;")}" loading="lazy">`,
    )
    .replace(
      /\[([^\]]+)\]\(([^)\s]+)\)/g,
      (_, t, href) => `<a href="${local(href)}">${t}</a>`,
    )
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>");
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[i]}</code>`);
}

const cells = (l) =>
  l
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((c) => c.trim());

function markdown(src) {
  const lines = src.split("\n");
  const out = [];
  const headings = [];
  const used = {};
  let para = [];
  let i = 0;
  let m;

  const flush = () => {
    if (para.length) out.push(`<p>${inline(para.join(" "))}</p>`);
    para = [];
  };

  while (i < lines.length) {
    const line = lines[i];

    if ((m = line.match(/^```\s*(\w*)\s*(.*?)\s*$/))) {
      flush();
      const body = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i]))
        body.push(lines[i++]);
      i++;
      const title = (m[2].match(/title=(\S+)/) || [])[1];
      const attrs =
        (m[1] ? "" : ' class="out"') +
        (title ? ` data-title="${attr(title)}"` : "");
      out.push(
        `<pre${attrs}><code>${highlight(body.join("\n"), m[1].toLowerCase())}</code></pre>`,
      );
      continue;
    }

    if ((m = line.match(/^(#{1,3})\s+(.*)$/))) {
      flush();
      const level = m[1].length;
      let id = "";
      if (level > 1) {
        id = slugify(m[2]) || "section";
        used[id] = (used[id] || 0) + 1;
        if (used[id] > 1) id += "-" + used[id];
        headings.push({ level, id, text: m[2] });
      }
      const anchor = id
        ? `<a class="anchor" href="#${id}" aria-label="Link to this section">#</a>`
        : "";
      out.push(
        `<h${level}${id ? ` id="${id}"` : ""}>${inline(m[2])}${anchor}</h${level}>`,
      );
      i++;
      continue;
    }

    if (/^---+\s*$/.test(line)) {
      flush();
      out.push("<hr>");
      i++;
      continue;
    }

    if (/^>\s?/.test(line)) {
      flush();
      const quote = [];
      while (i < lines.length && /^>\s?/.test(lines[i]))
        quote.push(lines[i++].replace(/^>\s?/, ""));
      out.push(`<blockquote>${inline(quote.join(" "))}</blockquote>`);
      continue;
    }

    if (
      line.startsWith("|") &&
      /^\|[\s:|-]*-[\s:|-]*\|?\s*$/.test(lines[i + 1] || "")
    ) {
      flush();
      const head = cells(line);
      const rows = [];
      i += 2;
      while (i < lines.length && lines[i].startsWith("|"))
        rows.push(cells(lines[i++]));
      const row = (r, tag) =>
        `<tr>${r.map((c) => `<${tag}>${inline(c)}</${tag}>`).join("")}</tr>`;
      out.push(
        `<div class="table"><table><thead>${row(head, "th")}</thead><tbody>${rows.map((r) => row(r, "td")).join("")}</tbody></table></div>`,
      );
      continue;
    }

    if ((m = line.match(/^([-*]|\d+\.)\s+/))) {
      flush();
      const tag = /\d/.test(m[1]) ? "ol" : "ul";
      const items = [];
      while (
        i < lines.length &&
        (m = lines[i].match(/^([-*]|\d+\.)\s+(.*)$/))
      ) {
        items.push(`<li>${inline(m[2])}</li>`);
        i++;
      }
      out.push(`<${tag}>${items.join("")}</${tag}>`);
      continue;
    }

    if (line.trim()) para.push(line.trim());
    else flush();
    i++;
  }

  flush();
  return { html: out.join("\n"), headings };
}

// Prose and code are kept apart so search can weigh them differently.
function toPlain(md) {
  const code = [];
  const prose = md.replace(/^```[^\n]*\n([\s\S]*?)^```[ \t]*$/gm, (_, c) => {
    code.push(c);
    return "";
  });
  const text = prose
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(?:[-*]|\d+\.)\s+/gm, "")
    .replace(/[`*#>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return { text, code: code.join(" ").replace(/\s+/g, " ").trim() };
}

function summary(text, max = 155) {
  if (text.length <= max) return text;
  return text.slice(0, max).replace(/\s+\S*$/, "") + "\u2026";
}

function longDate(iso) {
  return new Date(iso + "T00:00:00Z").toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

function loadPosts() {
  const dir = join(root, "content/posts");
  if (!existsSync(dir)) return [];
  const posts = [];
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".md"))) {
    const slug = file.slice(0, -3);
    if (!/^[\w-]+$/.test(slug))
      fail(`${file}: use only letters, numbers, - and _ in the file name`);
    const { meta, body } = readMd(join(dir, file));
    if (!meta.title) fail(`${file}: needs a title`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(meta.date || ""))
      fail(`${file}: date should look like 2026-12-09`);
    if (meta.draft === "true") continue;

    const { html, headings } = markdown(body);
    const { text, code } = toPlain(body);
    const seen = new Set();
    const tags = [];
    for (const name of (meta.tags || "")
      .replace(/^\[|\]$/g, "")
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean)) {
      const tslug = tagSlug(name);
      if (tslug && !seen.has(tslug)) {
        seen.add(tslug);
        tags.push({ name, slug: tslug });
      }
    }

    posts.push({
      slug,
      path: `/posts/${slug}/`,
      title: meta.title,
      date: meta.date,
      updated: meta.updated || "",
      description: meta.description || summary(text),
      tags,
      html,
      headings,
      toc: meta.toc === "true",
      text,
      code,
      minutes: Math.max(1, Math.round(text.split(/\s+/).length / 200)),
    });
  }
  posts.sort(
    (a, b) => b.date.localeCompare(a.date) || a.slug.localeCompare(b.slug),
  );
  return posts;
}

function loadTags(posts) {
  const tags = new Map();
  const spellings = new Map();
  for (const p of posts) {
    for (const t of p.tags) {
      if (!tags.has(t.slug))
        tags.set(t.slug, { slug: t.slug, name: t.name, posts: [] });
      tags.get(t.slug).posts.push(p);
      const s = spellings.get(t.slug) || new Map();
      s.set(t.name, (s.get(t.name) || 0) + 1);
      spellings.set(t.slug, s);
    }
  }
  for (const [slug, tag] of tags) {
    tag.name = [...spellings.get(slug)].sort((a, b) => b[1] - a[1])[0][0];
    const dir = join(root, "content/tags", slug + ".md");
    if (existsSync(dir)) {
      const { meta, body } = readMd(dir);
      tag.meta = meta;
      tag.intro = markdown(body).html;
    }
  }
  for (const p of posts)
    p.tags = p.tags.map((t) => ({ slug: t.slug, name: tags.get(t.slug).name }));
  return [...tags.values()].sort(
    (a, b) => b.posts.length - a.posts.length || a.name.localeCompare(b.name),
  );
}

const template = () => readFileSync(join(root, "templates/base.html"), "utf8");

function fill(tpl, vars) {
  return tpl.replace(/\{\{(\w+)\}\}/g, (_, k) => {
    if (!(k in vars)) fail(`templates/base.html: unknown placeholder {{${k}}}`);
    return vars[k];
  });
}

function revision() {
  try {
    return ` (${execSync("git rev-parse --short HEAD", {
      cwd: root,
      stdio: ["ignore", "pipe", "ignore"],
    })
      .toString()
      .trim()})`;
  } catch {
    return "";
  }
}

function write(path, data) {
  const file = join(dist, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data);
}

const tagLinks = (tags, cls = "tags") =>
  tags.length
    ? `<p class="${cls}">${tags.map((t) => `<a href="${base}/tags/${t.slug}/">${esc(t.name)}</a>`).join(" ")}</p>`
    : "";

const postItem = (p) => `<li>
  <time datetime="${p.date}">${p.date}</time>
  <div>
    <a href="${base}${p.path}">${inline(p.title)}</a>
    ${p.description ? `<p>${inline(p.description)}</p>` : ""}
    ${tagLinks(p.tags)}
  </div>
</li>`;

const postList = (posts, id = "") =>
  `<ul class="posts"${id ? ` id="${id}"` : ""}>\n${posts.map(postItem).join("\n")}\n</ul>`;

function build() {
  const started = Date.now();
  mdFiles = 0;
  site = JSON.parse(readFileSync(join(root, "site.json"), "utf8"));
  if (process.env.DEV_URL) site.url = process.env.DEV_URL;
  const url = new URL(site.url);
  origin = url.origin;
  base = url.pathname.replace(/\/$/, "");

  rmSync(dist, { recursive: true, force: true });
  cpSync(join(root, "static"), dist, { recursive: true });

  const posts = loadPosts();
  const tags = loadTags(posts);
  const home = existsSync(join(root, "content/index.md"))
    ? readMd(join(root, "content/index.md"))
    : { meta: { title: site.tagline }, body: "" };
  const about = existsSync(join(root, "content/about.md"))
    ? readMd(join(root, "content/about.md"))
    : null;

  const tpl = template();
  const rev = revision();
  const stamp =
    new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC";

  function page({
    path,
    title,
    description,
    content,
    type = "website",
    head = "",
    scripts = "",
    nav = "",
  }) {
    const html = fill(tpl, {
      lang: site.language || "en",
      title: attr(noTicks(title)),
      description: attr(noTicks(description)),
      canonical: origin + base + path,
      site_name: attr(site.name),
      og_type: type,
      base,
      head,
      scripts,
      content,
      nav_about: nav === "about" ? ' aria-current="page"' : "",
      nav_tags: nav === "tags" ? ' aria-current="page"' : "",
      source: site.source,
      files: String(mdFiles),
      rev,
      stamp,
    });
    write(
      join(path.replace(/^\//, ""), path.endsWith(".html") ? "" : "index.html"),
      html,
    );
  }

  const suffix = ` | ${site.name}`;

  page({
    path: "/",
    title: `${site.name} | ${site.tagline}`,
    description: home.meta.description || site.tagline,
    content: `<h1>${inline(home.meta.title || site.tagline)}</h1>
<div class="lede">${markdown(home.body).html}</div>
<form class="search" role="search" hidden>
  <input id="q" type="search" placeholder="search posts, or try tag:any" autocomplete="off" aria-label="Search posts">
</form>
${postList(posts, "posts")}
<ul class="posts" id="results" hidden></ul>`,
    scripts: `  <script src="${base}/search.js" defer></script>\n`,
  });

  if (about) {
    page({
      path: "/about/",
      title: (about.meta.title || "About") + suffix,
      description: about.meta.description || `About ${site.name}.`,
      content: `<h1>${inline(about.meta.title || "About")}</h1>\n${markdown(about.body).html}`,
      nav: "about",
    });
  }

  posts.forEach((p, i) => {
    const older = posts[i + 1];
    const newer = posts[i - 1];
    const link = (q, cls, label) =>
      `<a class="${cls}" href="${base}${q.path}"><small>${label}</small>${inline(q.title)}</a>`;
    const pair =
      older || newer
        ? `<div class="pn">${older ? link(older, "older", "Older") : ""}${newer ? link(newer, "newer", "Newer") : ""}</div>`
        : "";

    const sections = p.headings.filter((h) => h.level === 2);
    const toc =
      p.toc && sections.length > 1
        ? `<details class="toc"><summary>Contents</summary><ol>${sections.map((h) => `<li><a href="#${h.id}">${inline(h.text)}</a></li>`).join("")}</ol></details>`
        : "";

    const bits = [
      longDate(p.date),
      p.updated && `updated ${longDate(p.updated)}`,
      ...p.tags.map(
        (t) => `<a href="${base}/tags/${t.slug}/">${esc(t.name)}</a>`,
      ),
      `${p.minutes} min read`,
    ].filter(Boolean);

    const ld = {
      "@context": "https://schema.org",
      "@type": "BlogPosting",
      headline: noTicks(curly(p.title)),
      description: noTicks(curly(p.description)),
      datePublished: p.date,
      dateModified: p.updated || p.date,
      mainEntityOfPage: origin + base + p.path,
      author: { "@type": "Person", name: site.name, url: site.github },
      keywords: p.tags.map((t) => t.name).join(", "),
    };

    page({
      path: p.path,
      title: noTicks(curly(p.title)) + suffix,
      description: p.description,
      type: "article",
      head: `  <meta property="article:published_time" content="${p.date}">\n  <script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>\n`,
      content: `<article>
<h1>${inline(p.title)}</h1>
<p class="meta">${bits.join(", ")}</p>
${toc}
${p.html}
</article>
<nav class="post-nav">${pair}<a href="${base}/">All posts</a></nav>`,
    });
  });

  page({
    path: "/tags/",
    title: "Tags" + suffix,
    description: `Every tag on ${site.name}, with the number of posts under each.`,
    content: `<h1>Tags</h1>
<ul class="tag-list">
${tags.map((t) => `<li><a href="${base}/tags/${t.slug}/">${esc(t.name)}</a><span>${t.posts.length}</span></li>`).join("\n")}
</ul>`,
    nav: "tags",
  });

  for (const t of tags) {
    const n = t.posts.length;
    const heading = (t.meta && t.meta.title) || t.name;
    page({
      path: `/tags/${t.slug}/`,
      title: `${noTicks(heading)}, ${n} ${n === 1 ? "post" : "posts"}` + suffix,
      description:
        (t.meta && t.meta.description) ||
        `${n} ${n === 1 ? "post" : "posts"} tagged ${t.name} on ${site.name}.`,
      content: `<h1>${inline(heading)}</h1>
${t.intro ? `<div class="lede">${t.intro}</div>` : `<p class="meta">${n} ${n === 1 ? "post" : "posts"}</p>`}
${postList(t.posts)}
<p><a href="${base}/tags/">All tags</a></p>`,
      nav: "tags",
    });
  }

  page({
    path: "/404.html",
    title: "Not found" + suffix,
    description: "That page does not exist.",
    head: '  <meta name="robots" content="noindex">\n',
    content: `<h1>404</h1>\n<p>No such file or directory.</p>\n<p><a href="${base}/">Back to the posts</a></p>`,
  });

  const urls = [
    { loc: "/", date: posts[0]?.date },
    { loc: "/about/" },
    { loc: "/tags/" },
    ...tags.map((t) => ({ loc: `/tags/${t.slug}/`, date: t.posts[0].date })),
    ...posts.map((p) => ({ loc: p.path, date: p.updated || p.date })),
  ];
  write(
    "sitemap.xml",
    `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${origin}${base}${u.loc}</loc>${u.date ? `<lastmod>${u.date}</lastmod>` : ""}</url>`).join("\n")}
</urlset>
`,
  );
  write(
    "robots.txt",
    `User-agent: *\nAllow: /\n\nSitemap: ${origin}${base}/sitemap.xml\n`,
  );

  const absolute = (html) =>
    html
      .replace(/<a class="anchor".*?<\/a>/g, "")
      .replace(/(href|src)="\//g, `$1="${origin}/`)
      .replace(/]]>/g, "]]]]><![CDATA[>");
  const rfc822 = (d) => new Date(d + "T00:00:00Z").toUTCString();
  write(
    "feed.xml",
    `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel>
    <title>${esc(site.name)}</title>
    <link>${origin}${base}/</link>
    <description>${esc(home.meta.description || site.tagline)}</description>
    <language>${site.language || "en"}</language>
    <atom:link href="${origin}${base}/feed.xml" rel="self" type="application/rss+xml"/>
${posts
  .map(
    (p) => `    <item>
      <title>${esc(noTicks(curly(p.title)))}</title>
      <link>${origin}${base}${p.path}</link>
      <guid>${origin}${base}${p.path}</guid>
      <pubDate>${rfc822(p.date)}</pubDate>
${p.tags.map((t) => `      <category>${esc(t.name)}</category>\n`).join("")}      <description>${esc(noTicks(curly(p.description)))}</description>
      <content:encoded><![CDATA[${absolute(p.html)}]]></content:encoded>
    </item>`,
  )
  .join("\n")}
  </channel>
</rss>
`,
  );

  write(
    "search.json",
    JSON.stringify(
      posts.map((p) => ({
        title: noTicks(curly(p.title)),
        url: base + p.path,
        date: p.date,
        tags: p.tags.map((t) => t.name),
        description: noTicks(curly(p.description)),
        text: p.text,
        code: p.code,
      })),
    ),
  );

  console.log(
    `${posts.length} posts, ${tags.length} tags, ${mdFiles} markdown files in ${Date.now() - started}ms`,
  );
}

const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
  ".js": "text/javascript",
  ".json": "application/json",
  ".xml": "application/xml",
  ".txt": "text/plain",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
};

function serve(port) {
  process.env.DEV_URL = `http://localhost:${port}`;
  const run = () => {
    try {
      build();
    } catch (e) {
      console.error("build:", e.message);
    }
  };
  run();

  let timer;
  for (const d of ["content", "templates", "static"]) {
    watch(join(root, d), { recursive: true }, () => {
      clearTimeout(timer);
      timer = setTimeout(run, 100);
    });
  }
  watch(join(root, "site.json"), () => {
    clearTimeout(timer);
    timer = setTimeout(run, 100);
  });

  createServer((req, res) => {
    let path = normalize(
      decodeURIComponent(new URL(req.url, "http://x").pathname),
    );
    let file = join(dist, path);
    if (!file.startsWith(dist)) {
      res.writeHead(403).end();
      return;
    }
    if (existsSync(file) && statSync(file).isDirectory())
      file = join(file, "index.html");
    let status = 200;
    if (!existsSync(file)) {
      file = join(dist, "404.html");
      status = 404;
    }
    res.writeHead(status, {
      "content-type": types[extname(file)] || "application/octet-stream",
    });
    res.end(readFileSync(file));
  }).listen(port, () => console.log(`http://localhost:${port}`));
}

try {
  if (process.argv[2] === "serve") serve(Number(process.argv[3]) || 8000);
  else build();
} catch (e) {
  console.error("build:", e.message);
  process.exit(1);
}
