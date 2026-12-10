# Agent notes

## Git authorship (required)

Never attribute work to Cursor Agent on this repository.

- Do **not** commit, amend, tag, or merge as `Cursor Agent` / `cursoragent` / `cursoragent@cursor.com`.
- Do **not** add Cursor Agent to `package.json` `author` or `contributors`, README credits, or any other contributor listing.
- Before the first commit in a session, set the local git identity to the repo owner:

  ```bash
  git config user.name "rwr97"
  git config user.email "x0697x@gmail.com"
  ```

- Commit with that identity as both author and committer (for example via `GIT_AUTHOR_*` and `GIT_COMMITTER_*`). Do not leave Cursor Agent as the primary author with only a `Co-authored-by` trailer for the owner.
- If a Cursor-authored commit is already on a branch that will reach `main`, rewrite it onto `rwr97 <x0697x@gmail.com>` before merge so `cursoragent` does not appear under GitHub Contributors.
