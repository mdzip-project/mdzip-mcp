The MDZip MCP server now opens archives up to 1 GB by default, and installs in two more apps.

**Larger archives**

- The default size limit is now 1 GB (was 100 MB), in the server and in the Claude Desktop extension's settings. 100 MB refused real documents the server handles easily: a 146 MB archive lists, searches and reads in under a second per call, at about 270 MB of memory.
- Change it with `--max-file-mb <n>` as before, or in the Claude Desktop extension's settings. Archives may still unpack to at most 10 times the limit.
- If you installed the Claude Desktop extension before, it may keep its old limit of 100 MB: check "Largest file (MB)" in the extension's settings.

**More places to install it**

- Gemini CLI: `gemini extensions install https://github.com/mdzip-project/mdzip-mcp`
- Antigravity: `agy plugin install https://github.com/mdzip-project/mdzip-mcp/tree/main/antigravity`
- Claude Code: `mdzip-preview`, a new mod in the same marketplace as the `mdzip` plugin, shows `.mdz` documents beside the chat in the Claude desktop app. It views only; it doesn't use the server. `claude plugin install mdzip-preview@mdzip-project`

Everything else works as in 0.3.0: npm (`npx -y @mdzip/mcp-server`), the Claude Desktop extension ([`mdzip.mcpb`](https://github.com/mdzip-project/mdzip-mcp/releases/latest/download/mdzip.mcpb)), the plugin for Claude Code, Codex and the ChatGPT desktop app, and the [MCP Registry](https://registry.modelcontextprotocol.io/?q=mdzip).
