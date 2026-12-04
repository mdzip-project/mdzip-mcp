# MDZip preview for Claude

A Claude Code mod that shows MDZip (`.mdz`) documents in the Claude desktop app's browser pane, beside the chat, with a folder picker and a text view in a pane of its own. An `.mdz` file is a Markdown document with its images and other files in one zip. See [mdzip.org](https://mdzip.org).

It only views. To have Claude read, search and edit `.mdz` files, install the `mdzip` plugin from the same marketplace as well.

## Install

```
claude plugin marketplace add mdzip-project/mdzip-mcp
claude plugin install mdzip-preview@mdzip-project
```

If you already added the marketplace for the `mdzip` plugin, only the second line is needed.

## Use

- `/mdz <file>` renders an `.mdz` file as an HTML page with the MDZip renderer and opens it in the app's browser pane. The path is absolute or relative to the session's folder.
- `/mdz <folder>` lists the folder's `.mdz` files and subfolders as buttons in a pane: press a file to open it in the browser pane, a folder to go into it, or **↑** to go up.
- `/mdz` on its own reopens the folder pane where you left it, or browses the session's folder the first time.
- Right-clicking a selected `.mdz` path that isn't drawn as a link offers **Open in MDZip preview**. The app draws most paths in the chat as file links, and gives those its own menu, which mods can't add to, so `/mdz` is the reliable way in.

The page shows the archive's entry document with its layout, tables, sized pictures and highlighted code. It is written to `mdzip-preview/<name>/index.html` in your temp folder and opened from there, so it's a snapshot: open the file again after it changes. Links to other files in the archive don't follow.

The browser pane opens a local page only if it is under about 512 KB, and loads nothing beside it, so the preview fits everything into one page of at most 500,000 bytes:

- Each picture is in the page once, however often the document shows it (a chat export repeats its avatars hundreds of times), and a small script in the page puts it in place.
- Pictures go in smallest first while they fit. One that doesn't fit shows as a box with its name and size.
- A document whose text alone is too long is cut short, with a note at the end and a quarter of the room kept for pictures. Open it in [MDZip Studio](https://mdzip.org) to read it all.

The page's content security policy allows that one script and nothing else: no script in the document runs, and the page makes no network requests.

## Text view

Each file in the folder list also has a **text view** button, which shows the document in the mod's own pane instead. Use it for an archive with more than one Markdown file, such as a project-mode archive: it gets a row of buttons, one per file, and links to other Markdown files in the archive open in the pane. The text view has an **Open in browser pane** button too.

The pane draws Markdown only, so the common HTML tags in a document are turned into Markdown first: bold, italics, links, pictures, line breaks, rules and the like. Layout such as `align` and `style` has no Markdown form and is dropped, and a picture sized 64 px or smaller on both sides (an icon or avatar) is left out. Code blocks and tags it doesn't know, such as tables, are shown as written.

## Pictures in the text view

The app limits one pane drawing to 100,000 characters, and pictures are drawn inline as base64, which is a third larger than the file. So the pane holds about 66 KB of pictures at once:

- Pictures are drawn inline, in order, while they fit.
- A picture that doesn't fit becomes a **show picture** link that opens it alone.
- A picture too large even alone (over about 66 KB) gets a note pointing to [MDZip Studio](https://mdzip.org).

HTML `<img>` tags are drawn like Markdown pictures. Videos aren't shown in the pane.

## Limits

- Claude Code mods are early access, so an app update can change or break the preview.
- It draws in the desktop app. Mods can't change the app's file pane or its menu on file links, so clicking an `.mdz` file there still shows it as binary data: use `/mdz`.
- It reads files with your user account's permissions and sends nothing over the network. Opening a file writes one HTML file to your temp folder.

## How it's built

`hooks/register.tsx` is the mod, `hooks/page.ts` builds the browser-pane page, and `hooks/html.ts` turns a document's HTML into Markdown for the text view. `tests/` holds their tests: run them with `claude plugin test preview`, and check the mod with `claude plugin validate preview`, using a Claude Code version that supports mods.

`hooks/vendor/mdzip-render.js` is [`@mdzip/core-js`](https://github.com/mdzip-project/mdzip-core-js) 2.2.1 and the page renderer of `@mdzip/renderer` 0.2.0 bundled into one file, because a mod can import only files inside its own folder. To rebuild it, from an `mdzip-editor` checkout with `packages/renderer/dist/` built, in a POSIX shell:

```
printf "export { MdzArchiveCore } from '@mdzip/core-js';\nexport { renderMdzPage } from '@mdzip/renderer/page';\n" | npx -y esbuild@0.24 --bundle --format=esm --platform=neutral --main-fields=module,main --conditions=import --target=es2022 --minify --outfile=<this folder>/hooks/vendor/mdzip-render.js
perl -pi -e 's/await import\(([A-Za-z_\$][\w\$]*)\)/await Promise.reject(new Error("no jsdom in a mod"))/g' <this folder>/hooks/vendor/mdzip-render.js
```

The second line removes the renderer's dynamic `import()` of jsdom, which it uses only to sanitize, and which would stop the mod from loading; the preview renders with `sanitize: false` and blocks scripts with the page's content security policy instead. Then copy `@mdzip/core-js`'s `dist/index.d.ts` to `hooks/vendor/mdzip-core.d.ts` with `dist/mdz-core.d.ts` and `dist/spec.d.ts` beside it, update the renderer types in `hooks/vendor/mdzip-render.d.ts` if they changed, and update `hooks/vendor/THIRD_PARTY_NOTICES.md`.

## License

Apache-2.0. The bundled packages' licenses are in [`hooks/vendor/THIRD_PARTY_NOTICES.md`](hooks/vendor/THIRD_PARTY_NOTICES.md).
