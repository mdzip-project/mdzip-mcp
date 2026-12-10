The MDZip MCP server can now search a whole folder of `.mdz` files, edit part of a file, change several files at once, update an archive's details and check it before you share it.

**Find and fix**

- Search every `.mdz` in a folder at once: `mdz_search_text` takes `folder` instead of `archivePath`, so "which of my documents mention the Q3 budget?" is one call. Each match names its archive, one big archive can't fill the results, and a damaged archive is skipped and listed instead of failing the search. ([#4](https://github.com/mdzip-project/mdzip-mcp/issues/4))
- `mdz_edit_text` changes part of a text file by replacing an exact piece of text, so fixing one sentence no longer means sending the whole document back. The text must match once (or every time, with `replaceAll`), and the edit is refused if the file changed since it was read. ([#5](https://github.com/mdzip-project/mdzip-mcp/issues/5))

**Change and check whole archives**

- `mdz_write_entry` takes lists of writes, edits and removals and applies them in one save, all or nothing, each checked against its own hash. ([#3](https://github.com/mdzip-project/mdzip-mcp/issues/3))
- `mdz_update_manifest` changes an archive's title, mode, main document, description, author and other details, keeping every other field. ([#3](https://github.com/mdzip-project/mdzip-mcp/issues/3))
- `mdz_validate` checks an archive without changing it: format problems, links and images that point at nothing, and images nothing uses. Every write now reports broken links too. ([#3](https://github.com/mdzip-project/mdzip-mcp/issues/3))

**Easier to use with other tools and people**

- Images and other files from another MCP server can be saved as they come: pass the other tool's result block as `contentBlock`, with no base64 step or temp file. `contentBytes` and `data:` URLs work too. ([#2](https://github.com/mdzip-project/mdzip-mcp/issues/2))
- `mdz_create_archive` says how to open the new file, recommending [MDZip Studio](https://mdzip.org/studio) and naming other apps that open `.mdz` files, so an agent can tell someone new to MDZip what to do with it. ([#1](https://github.com/mdzip-project/mdzip-mcp/issues/1))

Install as before: npm (`npx -y @mdzip/mcp-server`), the Claude Desktop extension ([`mdzip.mcpb`](https://github.com/mdzip-project/mdzip-mcp/releases/latest/download/mdzip.mcpb)), the plugin for Claude Code, Codex and the ChatGPT desktop app, Gemini CLI, Antigravity, and the [MCP Registry](https://registry.modelcontextprotocol.io/?q=mdzip).
