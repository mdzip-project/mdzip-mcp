AI tools can now see the pictures in MDZip (`.mdz`) documents that they couldn't before, and the server is easier to install.

**Images**

- SVG images come back as their source text (exact labels, colours and sizes) plus a PNG rendering (layout, overlaps, clipping), so the AI can both read and see them. Before, they came back as an `image/svg+xml` image most clients can't show; Claude Desktop saved it to a file instead. Affects `mdz_read_image` and `mdz_review_document`.
- AVIF and ICO images come back as a note with their size, instead of an image the AI can't view.
- The renderer (resvg, compiled to WebAssembly) and the Noto Sans font are bundled: still one package with no dependencies, now about 5 MB.

**Install**

- Plugin for Claude Code, Codex and the ChatGPT desktop app. This repo is a marketplace for all three:
  - Claude Code: `claude plugin marketplace add mdzip-project/mdzip-mcp`, then `claude plugin install mdzip@mdzip-project`
  - Codex and ChatGPT: `codex plugin marketplace add mdzip-project/mdzip-mcp`, then install MDZip from the app's Plugins directory
- Listed in the [MCP Registry](https://registry.modelcontextprotocol.io) as `io.github.mdzip-project/mcp-server`.
- Or add it to any MCP client yourself:

```json
{
  "mcpServers": {
    "MDZip": {
      "command": "npx",
      "args": ["-y", "@mdzip/mcp-server"]
    }
  }
}
```
