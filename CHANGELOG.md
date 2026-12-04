# Changelog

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
