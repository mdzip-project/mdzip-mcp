# MDZip plugin for Antigravity

Lets Antigravity (the app, the `agy` CLI and the IDE) read, search and edit MDZip (`.mdz`) documents. An `.mdz` file is a Markdown document with its images and other files in one zip, so a whole document travels as a single file. See [mdzip.org](https://mdzip.org).

## Install

```sh
agy plugin install https://github.com/mdzip-project/mdzip-mcp/tree/main/antigravity
```

Antigravity asks before it uses each MDZip tool the first time.

## What it runs

The plugin adds one local MCP server, the [MDZip MCP server](https://github.com/mdzip-project/mdzip-mcp) (`@mdzip/mcp-server` on npm, Apache-2.0). Antigravity starts it with `npx -y @mdzip/mcp-server@0.4.0`, so it needs [Node.js](https://nodejs.org) 20 or later. The first start downloads that exact version from the npm registry; after that, npx uses its cache.

The server runs on your computer over stdio. It reads and writes only the `.mdz` files the AI asks it to, with your user account's permissions. It doesn't send your files or anything else over the network, collects no data, and has no telemetry. The only network use is npx downloading the package.

Its tools are the same as in the [Claude and Codex plugin](../plugin/README.md#tools). Write tools refuse to overwrite an archive that changed since it was read, and write to a temporary file first, so a failed write leaves the archive as it was.

## Options

The server can be limited to some folders (`--root <folder>`) or to reading only (`--read-only`). A plugin's settings are fixed, so to use these, add the server yourself instead, for example `agy mcp add MDZip npx -y @mdzip/mcp-server --read-only`. See the [server's README](https://github.com/mdzip-project/mdzip-mcp#readme).

## License

Apache-2.0. The server's third-party notices are in its npm package.
