# clone-nvim

Neovim-inspired TUI editor for TypeScript, built with [OpenTUI](https://github.com/anomalyco/opentui) + Bun. Focus: fast quick-edits of TS/TSX/JS with vim keys, gutter, search, and minimal framework-aware completion (React, Next, TS types).

## Run

```bash
bun install
bun run src/index.ts              # scratch buffer with help text
bun run src/index.ts fixtures/sample.ts
bun run src/index.ts path/to/file.ts
bun src/index.ts path/to/file.ts  # same
```

## Modes and keys

**Normal**
- `h/j/k/l` move
- `w` next word
- `b` prev word
- `e` end of word
- `0` `^` line start
- `$` line end
- `gg` top `G` bottom (`:{num}` also jumps)
- `x` delete char
- `dd` delete line
- `yy` yank line
- `y{motion}`/`d{motion}`/`c{motion}` with count
- `p` paste after
- `P` paste before
- `J` join
- `>`/`<` indent
- `u` undo
- `<C-r>` redo
- `v` visual
- `V` visual line
- `i` `a` `A` `I` `o` `O` insert
- `/` search
- `n`/`N` next/prev match
- `:` command
- `<C-d>`/`<C-u>` half-page.

**Insert**
Type, `<Esc>` or `<C-c>` to normal, `<Tab>` inserts 2 spaces or confirms completion, `<C-n>`/`<C-p>` cycle completions, `<C-w>` delete word, `<C-Space>` trigger completion, enter does auto-indent.

**Visual** (`v`/`V`)
Move to extend, `y` yank, `d`/`x` delete, `c` change, `>` indent, `<` outdent, `<Esc>` cancel.

**Command** (`:`)
`:w` save, `:w <path>` save as, `:q` quit (blocks if dirty), `:q!` force quit, `:wq` / `:x` save and quit, `:e <path>` open file, `:noh` clear search, `:{num}` go to line.

**Search** (`/`)
Type query, enter jumps to next match and highlights (`:noh` to clear).

## Completion

Minimal, no LSP. Triggered in insert after 1 char or `.` or `<C-Space>`. Sources: buffer words, TS keywords/types (`Pick`, `Omit`, `Promise`, etc.), React/Next (`useState`, `useEffect`, `Link`, `Image`, `GetServerSideProps`), and `console`/`fetch`/`JSON`. Popup shows up to 8 items, `<Tab>` or `<Enter>` confirms, `<C-n>`/`<C-p>` cycle.

## Layout

Header shows file name, dirty `[+]`, filetype, line count. Statusline shows mode, file, pending keys, cursor `row:col offset`. Cmdline at bottom shows hints or messages. Gutter via `LineNumberRenderable`, cursor block/line per mode, selection uses `colors.selection`.

## Files

```
src/
  index.ts            # renderer, layout, vim engine, key handlers
  editor/theme.ts     # SyntaxStyle (tokyo-night) + colors
  editor/completions.ts # TS + framework dictionaries, prefix logic
  editor/file.ts      # filetype, Bun.file read/write
fixtures/sample.ts
tests/completions.test.ts
```

## Dev

```bash
bun tsc --noEmit
bun test
```

Built for Bun; OpenTUI native bindings via Zig. No Node FFI needed for tests.
