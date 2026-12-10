# Changelog

## 0.5.1 (2026-12-09)

- The AGENTS.md that `mdz_create_archive` adds now comes from `@mdzip/core-js` 2.3, the same guide MDZip's other apps use. Its note for humans says the MDZip MCP server added it; before, it said the MDZip VS Code extension had. When no MDZip MCP server is available, it points agents to https://mdzip.org/mcp instead of the VS Code extension's commands.

## 0.5.0 (2026-12-09)

- The tools as a library: `require('@mdzip/mcp-server/tools')` gives `listTools`, `callTool` (with `roots` and `readOnly` options, as `--root` and `--read-only`), `toToolErrorResult`, `isReadOnlyTool`, `TOOL_DEFINITIONS`, `createMdzMcpServer` and what the stdio server sets up, with TypeScript declarations. It's bundled like the server (`dist/tools.js`), so it adds no dependencies; the package is now about 4.4 MB to download. The MDZip VS Code extension uses it instead of its own copy of the tools. See "Use the tools in your own program" in the README.

## 0.4.0 (2026-12-09)

- `mdz_create_archive` says how to open the new file: its result has `viewer`, with opening instructions that recommend [MDZip Studio](https://mdzip.org/studio) (free for Windows, macOS and Linux) and name other apps that open `.mdz` files, plus the same instructions as a plain-text block. The tool description asks agents to pass them on once to users who may not know MDZip. It's fixed text, so creating an archive still needs no network. ([#1](https://github.com/mdzip-project/mdzip-mcp/issues/1))
- Binary content without base64 or temp files: `mdz_write_entry` and `mdz_create_archive` take `contentBlock`, a content block exactly as another MCP tool returned it (an image or audio block, an embedded resource, a text block, or a `resource_link` with a `file:` URI inside the allowed folders), and `contentBytes`, a list of byte values. `contentBase64` also takes a `data:` URL. ([#2](https://github.com/mdzip-project/mdzip-mcp/issues/2))
- Batch changes: `mdz_write_entry` without `entryPath` takes `writes`, `edits` and `removals` lists and applies them in one archive rewrite, all or nothing, each guarded by its own `expectedEntryHash`. ([#3](https://github.com/mdzip-project/mdzip-mcp/issues/3))
- New tool `mdz_update_manifest`: change an archive's title, mode, entry point, description, author, language, license, version, keywords or cover, keeping every other manifest field. Guarded by `manifest.json`'s hash; an `entryPoint` that isn't a Markdown file in the archive is refused. ([#3](https://github.com/mdzip-project/mdzip-mcp/issues/3))
- New tool `mdz_validate`: check an archive without changing it, for format errors and warnings, images and links that point at nothing in the archive, and images nothing uses. Every write now also reports links that don't resolve (`unresolvedLinks`), next to the images it already reported. ([#3](https://github.com/mdzip-project/mdzip-mcp/issues/3))
- `mdz_search_text` searches a whole folder: pass `folder` instead of `archivePath` (or neither, to search every allowed folder) to search every `.mdz` in a folder tree in one call. Each match gives its archive; `maxResultsPerArchive` keeps one archive from filling the results; the result says when a limit stopped the search early, and lists damaged archives it skipped. `archivePath` searches work as before. ([#4](https://github.com/mdzip-project/mdzip-mcp/issues/4))
- New tool `mdz_edit_text`: change part of a text file by replacing an exact piece of text, without sending the whole file. The text must match once (or every time, with `replaceAll`); LF text matches a CRLF file; guarded by `expectedEntryHash`; refused for `manifest.json`, binary files and `--read-only`. ([#5](https://github.com/mdzip-project/mdzip-mcp/issues/5))

## 0.3.1 (2026-12-03)

- The default size limit is now 1 GB (was 100 MB), in the server and in the Claude Desktop extension's settings. 100 MB refused real documents the server handles easily: a 146 MB archive lists, searches and reads in under a second per call at about 270 MB of memory. Change it with `--max-file-mb <n>` as before; archives may still unpack to 10 times the limit.
- Install it as a Gemini CLI extension: `gemini extensions install https://github.com/mdzip-project/mdzip-mcp` (see the README).
- Install it as an Antigravity plugin: `agy plugin install https://github.com/mdzip-project/mdzip-mcp/tree/main/antigravity` (see the README).
- New in the Claude Code marketplace: `mdzip-preview` 0.1.0, a mod that shows `.mdz` documents in a pane in the Claude desktop app, or as a full HTML page in its browser pane (`claude plugin install mdzip-preview@mdzip-project`; see [preview/README.md](preview/README.md)).

## 0.3.0 (2026-11-30)

- Claude Desktop extension: download `mdzip.mcpb` from the release and install it in Claude Desktop (Settings → Desktop app → Extensions, drag the file onto the page). No Node.js needed; choose the folders it may use, read-only and the size limit when you install it.
- `--roots <folder>...` takes several folders at once, and `--read-only=true` or `--read-only=false` sets read-only from a setting.

## 0.2.0 (2026-11-30)

- Install it as a plugin in Claude Code, Codex and the ChatGPT desktop app: this repo is a plugin marketplace for all three (see the README).
- Listed in the MCP Registry as `io.github.mdzip-project/mcp-server`.

- SVG images are returned as their source text plus a PNG rendering, so AI clients can read and see them. Before, they came back as an `image/svg+xml` image the model couldn't view (Claude Desktop saved it to a file instead). Affects `mdz_read_image` and `mdz_review_document`.
- AVIF and ICO images are returned as a note with their size instead of an image block the model can't view.
- The SVG renderer (resvg, compiled to WebAssembly) and the Noto Sans font are bundled into the server: still one package with no dependencies, now about 5 MB.

## 0.1.0 (2026-11-25)

First release: a standalone MCP server for MDZip (`.mdz`) documents that runs over stdio with only Node.js 20 or later.

- The same 10 tools as the server bundled with the MDZip VS Code extension: review, list, search and read archives, and create, write and remove files in them, with content-hash checks against overwriting changes made elsewhere.
- `mdz_find_archives`: find `.mdz` files in a folder and its subfolders.
- `--root <folder>`: limit the server to chosen folders (links are followed before the check).
- `--read-only`: offer only the tools that read.
- `--max-file-mb <n>`: size limits on archives, copied files and inline content (default 100 MB; archives may unpack to 10 times that).
- Archives are written atomically, so a crash or full disk mid-write leaves the old archive whole.
- Tools carry read/write hints (`readOnlyHint`, `destructiveHint`) so clients can ask before writes.
