# Notes

To write a post, add `posts/some-name.md` that starts like this.

    ---
    title: The title
    date: 2026-12-20
    tags: any
    description: One line for the home page.
    ---

Then write. Use `##` for sections.

Add `"some-name"` to `posts/index.json`, commit, push.

A code fence with a language gets colours (zig, c, cpp, java, rust, go, python, bash, js). A fence with no language is shown as plain output.

`about.md` works the same way.

To preview, run `python3 -m http.server` here and open localhost:8000.
