The MDZip MCP server's tools can now be used as a library, without starting the server: `require('@mdzip/mcp-server/tools')`. The MDZip VS Code extension uses it from 1.8.0 on, so the extension and the standalone server run the same tools.

- `listTools` and `callTool` give the same tool set as the server, with `roots` and `readOnly` options that work like `--root` and `--read-only`. `toToolErrorResult` returns the server's error result for a failed call, and `isReadOnlyTool` says whether a tool only reads. `createMdzMcpServer` connects the server to any MCP transport. The library comes with TypeScript declarations.
- The library is bundled like the server, so the package still has no dependencies. It's now about 4.4 MB to download, up from 2.2 MB.
- The tools themselves haven't changed since 0.4.0.

Install as before: npm (`npx -y @mdzip/mcp-server`), the Claude Desktop extension ([`mdzip.mcpb`](https://github.com/mdzip-project/mdzip-mcp/releases/latest/download/mdzip.mcpb)), the plugin for Claude Code, Codex and the ChatGPT desktop app, Gemini CLI, Antigravity, and the [MCP Registry](https://registry.modelcontextprotocol.io/?q=mdzip).
