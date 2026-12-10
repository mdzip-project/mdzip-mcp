# MDZip plugin

Lets Claude, Codex and ChatGPT read, search and edit MDZip (`.mdz`) documents. An `.mdz` file is a Markdown document with its images and other files in one zip, so a whole document travels as a single file. See [mdzip.org](https://mdzip.org).

## What it runs

The plugin adds one local MCP server, the [MDZip MCP server](https://github.com/mdzip-project/mdzip-mcp) (`@mdzip/mcp-server` on npm, Apache-2.0). The app starts it with `npx -y @mdzip/mcp-server@0.3.1`, so it needs [Node.js](https://nodejs.org) 20 or later. The first start downloads that exact version from the npm registry; after that, npx uses its cache.

The server runs on your computer over stdio. It reads and writes only the `.mdz` files the AI asks it to, with your user account's permissions. It doesn't send your files or anything else over the network, collects no data, and has no telemetry. The only network use is npx downloading the package.

## Install

- **Claude Code:** `claude plugin marketplace add mdzip-project/mdzip-mcp`, then `claude plugin install mdzip@mdzip-project`.
- **Codex and the ChatGPT desktop app:** on the app's **Plugins** page, click **Add** and add a plugin marketplace with `mdzip-project/mdzip-mcp` as the source (Git ref `main`, no sparse paths), or run `codex plugin marketplace add mdzip-project/mdzip-mcp`. Then install MDZip from the **Plugins** directory (choose the MDZip marketplace in its source picker).

The folder holds both formats: `.claude-plugin/plugin.json` and `.mcp.json` for Claude, `plugin.json` and `mcp.json` (Agent Plugins) for Codex and ChatGPT.

## Tools

| Tool | What it does |
|---|---|
| `mdz_find_archives` | Find `.mdz` files in a folder and its subfolders |
| `mdz_review_document` | The main Markdown document, its images, and a content hash for safe writes |
| `mdz_list_entries` | Every file in the archive |
| `mdz_search_text` | Search the text in one archive, or in every archive in a folder |
| `mdz_read_text` | Read one text file |
| `mdz_read_image` | Read one image |
| `mdz_read_markdown_embedded_images` | The Markdown with its images inlined |
| `mdz_validate` | Check an archive for format problems and broken links, without changing it |
| `upsert_canonical_document` | Replace the main document |
| `mdz_create_archive` | Create a new `.mdz` from files |
| `mdz_write_entry` | Add or replace a file in an archive, or change several in one go |
| `mdz_edit_text` | Replace an exact piece of text in a file, without sending the whole file |
| `mdz_update_manifest` | Change an archive's title, main document or other details |
| `mdz_remove_entry` | Remove a file from an archive |

Each tool is marked as reading or writing, so the app can ask before it changes a file. Write tools refuse to overwrite an archive that changed since it was read, and write to a temporary file first, so a failed write leaves the archive as it was.

## Options

The server can be limited to some folders (`--root <folder>`) or to reading only (`--read-only`). A plugin's settings are fixed, so to use these, add the server to your client yourself as the [server's README](https://github.com/mdzip-project/mdzip-mcp#readme) describes instead of installing this plugin.

## License

Apache-2.0. The server's third-party notices are in its npm package.
