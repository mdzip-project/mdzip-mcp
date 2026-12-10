The AGENTS.md that `mdz_create_archive` adds to a new archive now comes from `@mdzip/core-js` 2.3, the same guide MDZip's other apps use.

- Its note for humans says the [MDZip MCP server](https://mdzip.org/mcp) added the file. Before, it said the MDZip VS Code extension had.
- When an agent has no MDZip MCP server, the guide points it to https://mdzip.org/mcp and `npx -y @mdzip/mcp-server` instead of the VS Code extension's commands.

Install as before: npm (`npx -y @mdzip/mcp-server`), the Claude Desktop extension ([`mdzip.mcpb`](https://github.com/mdzip-project/mdzip-mcp/releases/latest/download/mdzip.mcpb)), the plugin for Claude Code, Codex and the ChatGPT desktop app, Gemini CLI, Antigravity, and the [MCP Registry](https://registry.modelcontextprotocol.io/?q=mdzip).
