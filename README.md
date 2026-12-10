# writings

Markdown in, static site out. No dependencies, just Node 20 or newer.

## Writing

Add `content/posts/some-name.md`:

    ---
    title: The title
    date: 2026-12-20
    tags: Zig, utils
    description: One line for the home page and search results.
    ---

    Write here. Use `##` for sections.

Run `node build.mjs`, or `node build.mjs serve` to preview on localhost:8000 with rebuild on save. Push to `main` and the workflow in `.github/workflows/pages.yml` publishes it.

The file name becomes the URL, so `some-name.md` ends up at `/posts/some-name/`.

Optional front matter: `updated: 2026-12-22`, `toc: true` for a contents list, `draft: true` to keep a post out of the build.

Code fences take a language for colour (zig, c, cpp, java, rust, go, python, bash, js). A fence with no language is shown as plain output. To label a block with a file name: ` ```zig title=time.zig `.

## Tags

Tags in the front matter get a page each at `/tags/<tag>/`. Spelling is merged case-insensitively. To give a tag page an intro and its own description, add `content/tags/zig.md` with a `description:` and some text. Without it the page gets a generic description.

Search on the home page matches titles, tags, descriptions, prose and code. `tag:zig` limits it to a tag. Press `/` to focus the box.

## Layout

    content/index.md      home page intro
    content/about.md
    content/posts/        one file per post
    content/tags/         optional tag intros
    templates/base.html   the one page template
    static/               copied to the site root as is
    site.json             name, url, links
    build.mjs

Before the first deploy, check `url` and `source` in `site.json`. In the repository settings, set Pages to deploy from GitHub Actions.

Files in `static/` are served from the root, so an image at `static/img/a.png` is `![alt](/img/a.png)` in a post.
