The MDZip MCP server now installs in Claude Desktop as an extension, with no Node.js needed.

**Claude Desktop extension**

- Download [`mdzip.mcpb`](https://github.com/mdzip-project/mdzip-mcp/releases/latest/download/mdzip.mcpb) below.
- In Claude Desktop, open **Settings**, type "extension" in the settings search box, and use the install button to choose the file.
- Then click **Configure** on the extension and turn it on; it stays off until you do. There you choose the folders Claude may use (Documents by default), whether it's read-only, and the largest file size.
- Claude Desktop runs it with its own Node.js, so you don't need Node installed.

**Options**

- `--roots <folder>...` takes several folders at once, up to the next option.
- `--read-only=true` or `--read-only=false` sets read-only from a setting.

Everything else works as in 0.2.0: npm (`npx -y @mdzip/mcp-server`), the plugin for Claude Code, Codex and the ChatGPT desktop app, and the [MCP Registry](https://registry.modelcontextprotocol.io/?q=mdzip).
