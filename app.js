(() => {
  "use strict";

  const root = document.documentElement;
  const main = document.getElementById("content");
  const page = document.body.dataset.page; // "home", "post" or "about"

  // Set the saved theme straight away so the page doesn't flash the wrong one.
  try {
    const saved = localStorage.getItem("theme");
    if (saved) root.setAttribute("data-theme", saved);
  } catch {}

  
  // Small helpers
  

  const esc = (s) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  const span = (cls, text) => `<span class="${cls}">${esc(text)}</span>`;

  async function getText(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(res.status);
    return res.text();
  }

  function formatDate(iso) {
    const d = new Date(iso + "T00:00:00");
    if (isNaN(d)) return iso;
    return d.toLocaleDateString("en-GB", {
      day: "numeric",
      month: "long",
      year: "numeric",
    });
  }

  
  // Syntax highlighting
  // Each language only needs a comment style and a few word lists.
  // To add one, add a line to LANGS.
  

  const set = (s) => new Set(s.split(" "));
  const lang = (comment, kw, types = "", caps = false) => ({
    comment,
    kw: set(kw),
    types: set(types),
    caps, // treat Capitalised words as types (Java, Rust, Zig)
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

  // Other names people write after the three backticks.
  Object.assign(LANGS, {
    cpp: LANGS.c,
    rs: LANGS.rust,
    py: LANGS.python,
    sh: LANGS.bash,
    javascript: LANGS.js,
    ts: LANGS.js,
  });

  // One regex per language, built once. It reads the code left to right and
  // every character lands in exactly one group, so nothing gets coloured twice.
  const regexCache = {};
  function tokenRegex(L) {
    const key = L.comment;
    if (regexCache[key]) return regexCache[key];
    const comment =
      L.comment === "//"
        ? String.raw`//[^\n]*|/\*[\s\S]*?\*/`
        : String.raw`#[^\n]*`;
    const parts = [
      `(?<comment>${comment})`,
      String.raw`(?<string>"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')`,
      String.raw`(?<number>\b\d[\w.]*)`,
      String.raw`(?<builtin>@\w+)`,
      String.raw`(?<call>[A-Za-z_]\w*(?=\s*\())`, // a word followed by "("
      String.raw`(?<word>[A-Za-z_]\w*)`,
      String.raw`(?<other>[\s\S])`,
    ];
    return (regexCache[key] = new RegExp(parts.join("|"), "g"));
  }

  function highlight(code, name) {
    const L = LANGS[name];
    if (!L) return esc(code); // unknown or no language, leave it plain

    return code.replace(tokenRegex(L), (...args) => {
      const g = args.at(-1); // the named groups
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

  
  // Markdown
  // Covers what a blog post needs. Headings, paragraphs, lists, quotes,
  // code fences, rules, links, images, bold, italics and `inline code`.
  

  // Formatting inside a line of text.
  function inline(text) {
    // Pull out `code` first so nothing inside it gets touched.
    const codes = [];
    let s = esc(text).replace(/`([^`]+)`/g, (_, c) => {
      codes.push(c);
      return `\u0000${codes.length - 1}\u0000`;
    });

    s = s
      .replace(/(\w)'(\w)/g, "$1\u2019$2") // I'm -> I’m
      .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, '<img src="$2" alt="$1">')
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2">$1</a>')
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>");

    // Put the code back.
    return s.replace(
      /\u0000(\d+)\u0000/g,
      (_, i) => `<code>${codes[i]}</code>`,
    );
  }

  // Whole documents, one block at a time.
  function markdown(src) {
    const lines = src.split("\n");
    const out = [];
    let para = [];
    let i = 0;

    const endParagraph = () => {
      if (para.length) out.push(`<p>${inline(para.join(" "))}</p>`);
      para = [];
    };

    while (i < lines.length) {
      const line = lines[i];
      let m;

      // ``` fenced code. No language means plain program output.
      if ((m = line.match(/^```\s*(\w*)\s*$/))) {
        endParagraph();
        const body = [];
        i++;
        while (i < lines.length && !/^```/.test(lines[i]))
          body.push(lines[i++]);
        i++; // skip the closing fence
        const cls = m[1] ? "" : ' class="out"';
        const html = highlight(body.join("\n"), m[1].toLowerCase());
        out.push(`<pre${cls}><code>${html}</code></pre>`);
        continue;
      }

      // # Heading (one to three hashes)
      if ((m = line.match(/^(#{1,3})\s+(.*)$/))) {
        endParagraph();
        const n = m[1].length;
        out.push(`<h${n}>${inline(m[2])}</h${n}>`);
        i++;
        continue;
      }

      // --- rule
      if (/^---+\s*$/.test(line)) {
        endParagraph();
        out.push("<hr>");
        i++;
        continue;
      }

      // > quote
      if (/^>\s?/.test(line)) {
        endParagraph();
        const quote = [];
        while (i < lines.length && /^>\s?/.test(lines[i]))
          quote.push(lines[i++].replace(/^>\s?/, ""));
        out.push(`<blockquote>${inline(quote.join(" "))}</blockquote>`);
        continue;
      }

      // - bullet or 1. numbered list (flat, no nesting)
      if ((m = line.match(/^([-*]|\d+\.)\s+/))) {
        endParagraph();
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

      // Blank line ends a paragraph, anything else adds to it.
      if (line.trim()) para.push(line.trim());
      else endParagraph();
      i++;
    }

    endParagraph();
    return out.join("\n");
  }

  // The block between the two --- lines at the top of a file.
  function splitFrontMatter(text) {
    text = text.replace(/\r/g, "");
    const meta = {};
    const m = text.match(/^---\n([\s\S]*?)\n---\n?/);
    if (m) {
      for (const line of m[1].split("\n")) {
        const kv = line.match(/^(\w+):\s*(.*)$/);
        if (kv) meta[kv[1]] = kv[2];
      }
      text = text.slice(m[0].length);
    }
    return { meta, body: text };
  }

  
  // Pages
  
  // Browsers block fetch() on files opened straight from disk.
  function showError() {
    main.innerHTML =
      "<h1>Couldn’t load that</h1>" +
      "<p>If you opened this file straight from your disk, browsers block it. " +
      "Run <code>python3 -m http.server</code> in this folder and open " +
      "<code>localhost:8000</code>. On GitHub Pages it just works.</p>";
  }

  // Home: read posts/index.json, load each post's front matter, list newest first.
  async function showHome() {
    const list = document.getElementById("posts");
    try {
      const slugs = JSON.parse(await getText("posts/index.json"));
      const posts = await Promise.all(
        slugs.map(async (slug) => {
          const { meta } = splitFrontMatter(await getText(`posts/${slug}.md`));
          return { ...meta, slug };
        }),
      );
      posts.sort((a, b) => (b.date || "").localeCompare(a.date || ""));

      list.innerHTML = posts
        .map(
          (p) => `<li>
            <time datetime="${esc(p.date || "")}">${esc(p.date || "")}</time>
            <div>
              <a href="post.html?p=${p.slug}">${inline(p.title || p.slug)}</a>
              ${p.description ? `<p>${inline(p.description)}</p>` : ""}
            </div>
          </li>`,
        )
        .join("");
    } catch {
      list.innerHTML = "<li><div>No posts yet.</div></li>";
    }
  }

  // Post and About share the same flow. Only the file and the header differ.
  async function showDocument() {
    let url;
    if (page === "about") {
      url = "about.md";
    } else {
      // Only letters, numbers, - and _ so nobody can point this at another file.
      const slug = new URLSearchParams(location.search).get("p") || "";
      if (/^[\w-]+$/.test(slug)) url = `posts/${slug}.md`;
    }
    if (!url) return showError();

    try {
      const { meta, body } = splitFrontMatter(await getText(url));
      const isPost = page === "post";

      let byline = "";
      if (isPost) {
        const minutes = Math.max(1, Math.round(body.split(/\s+/).length / 200));
        const bits = [
          meta.date && formatDate(meta.date),
          meta.tags && esc(meta.tags),
          `${minutes} min read`,
        ];
        byline = `<p class="meta">${bits.filter(Boolean).join(", ")}</p>`;
      }

      document.title = `${(meta.title || "").replace(/`/g, "")} | Soumyajit Bala`;
      main.innerHTML = `<h1>${inline(meta.title || "")}</h1>${byline}${markdown(body)}`;
      addCopyButtons();
    } catch {
      showError();
    }
  }

  // A small "copy" button on every code block except plain output.
  function addCopyButtons() {
    for (const pre of document.querySelectorAll("pre:not(.out)")) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = "copy";
      btn.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(
            pre.querySelector("code").innerText,
          );
          btn.textContent = "copied";
          setTimeout(() => (btn.textContent = "copy"), 1200);
        } catch {
          btn.textContent = "ctrl+c"; // clipboard blocked, let them do it by hand
        }
      });
      pre.appendChild(btn);
    }
  }

  if (page === "home") showHome();
  else showDocument();

  
  // Theme
  // Follows the system until you press the button, then remembers your pick.

  const themeButton = document.querySelector("button.theme");

  function isDark() {
    const set = root.getAttribute("data-theme");
    return set
      ? set === "dark"
      : matchMedia("(prefers-color-scheme: dark)").matches;
  }

  // The button names the theme you'd switch to.
  const updateLabel = () => {
    if (themeButton) themeButton.textContent = isDark() ? "light" : "dark";
  };

  themeButton?.addEventListener("click", () => {
    const next = isDark() ? "light" : "dark";
    root.setAttribute("data-theme", next);
    try {
      localStorage.setItem("theme", next);
    } catch {}
    updateLabel();
  });

  updateLabel();
})();
