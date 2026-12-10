(() => {
  const input = document.getElementById("q");
  const list = document.getElementById("posts");
  const results = document.getElementById("results");
  if (!input || !list || !results) return;

  const indexUrl = new URL("search.json", document.currentScript.src);
  input.form.hidden = false;

  const words = (s) => s.toLowerCase().match(/[\p{L}\p{N}_]+/gu) || [];
  const esc = (s) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  let loading;
  const load = () =>
    (loading ||= fetch(indexUrl)
      .then((r) => r.json())
      .then((docs) =>
        docs.map((d) => ({
          ...d,
          titleWords: words(d.title),
          tagWords: words(d.tags.join(" ")),
          tagNames: d.tags.map((t) => t.toLowerCase()),
          descWords: words(d.description),
          textWords: words(d.text),
          codeWords: words(d.code),
        })),
      ));

  function parse(q) {
    const tags = [];
    const terms = [];
    for (const part of q.trim().split(/\s+/).filter(Boolean)) {
      if (/^tag:/i.test(part)) {
        if (part.length > 4) tags.push(part.slice(4).toLowerCase());
      } else {
        terms.push(...words(part));
      }
    }
    return { tags, terms };
  }

  const field = (ws, t, exact, prefix) =>
    ws.includes(t) ? exact : ws.some((w) => w.startsWith(t)) ? prefix : 0;
  const count = (ws, t, cap) =>
    Math.min(ws.filter((w) => w.startsWith(t)).length, cap);

  function score(d, { tags, terms }) {
    for (const t of tags) {
      if (!d.tagNames.some((n) => n === t || n.startsWith(t))) return 0;
    }
    let total = tags.length ? 1 : 0;
    for (const t of terms) {
      const s =
        field(d.titleWords, t, 12, 8) +
        field(d.tagWords, t, 10, 5) +
        field(d.descWords, t, 4, 2) +
        count(d.textWords, t, 5) +
        count(d.codeWords, t, 5) * 0.5;
      if (!s) return 0;
      total += s;
    }
    return total;
  }

  function snippet(d, terms) {
    if (!terms.length) return d.description;
    const re = new RegExp("(" + terms.join("|") + ")", "giu");
    for (const src of [d.description, d.text, d.code]) {
      const low = src.toLowerCase();
      const hits = terms.map((t) => low.indexOf(t)).filter((i) => i >= 0);
      if (!hits.length) continue;
      const at = Math.min(...hits);
      const start = Math.max(0, at - 50);
      const end = Math.min(src.length, at + 110);
      const cut =
        (start ? "\u2026" : "") +
        src.slice(start, end) +
        (end < src.length ? "\u2026" : "");
      return cut
        .split(re)
        .map((p, i) => (i % 2 ? `<mark>${esc(p)}</mark>` : esc(p)))
        .join("");
    }
    return esc(d.description);
  }

  function show(docs, q) {
    const parsed = parse(q);
    if (!parsed.terms.length && !parsed.tags.length) {
      results.hidden = true;
      list.hidden = false;
      return;
    }
    const found = docs
      .map((d) => ({ d, s: score(d, parsed) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s || b.d.date.localeCompare(a.d.date))
      .map((x) => x.d);

    list.hidden = true;
    results.hidden = false;
    results.innerHTML = found.length
      ? found
          .map(
            (d) => `<li>
  <time datetime="${d.date}">${d.date}</time>
  <div>
    <a href="${d.url}">${esc(d.title)}</a>
    <p>${snippet(d, parsed.terms)}</p>
  </div>
</li>`,
          )
          .join("")
      : `<li><div><p>Nothing matches <code>${esc(q.trim())}</code>. Try fewer words, or a tag like <code>tag:any</code>.</p></div></li>`;
  }

  const run = () => {
    const q = input.value;
    history.replaceState(
      null,
      "",
      q.trim() ? "?q=" + encodeURIComponent(q) : location.pathname,
    );
    load()
      .then((docs) => show(docs, q))
      .catch(() => {});
  };

  input.addEventListener("focus", load, { once: true });
  input.addEventListener("input", run);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      input.value = "";
      run();
    }
  });
  document.addEventListener("keydown", (e) => {
    if (
      e.key === "/" &&
      document.activeElement !== input &&
      !e.metaKey &&
      !e.ctrlKey
    ) {
      e.preventDefault();
      input.focus();
    }
  });

  const initial = new URLSearchParams(location.search).get("q");
  if (initial) {
    input.value = initial;
    run();
  }
})();
