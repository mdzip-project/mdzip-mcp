// [mdzip-mcp] How image entries are returned to the client. Not in mdzip-vscode, which
// sends every image as an image block with its own MIME type.
//
// MCP clients backed by Claude can only show PNG, JPEG, GIF and WebP image blocks. Other
// types used to come back as an image block the model couldn't view (Claude Desktop
// saves it to a file instead). Now:
//   - PNG, JPEG, GIF, WebP: an image block, as before.
//   - SVG: the source as text (exact labels, colours, sizes) plus a PNG rendering
//     (layout, overlaps, clipping). Rendered with resvg compiled to WebAssembly, so it
//     runs the same on every platform, can't read files or the network, and uses only
//     the bundled Noto Sans font: any font-family in the SVG is drawn in Noto Sans.
//   - Anything else (AVIF, ICO): a text note with the size, no image.
import { initWasm, Resvg } from '@resvg/resvg-wasm';
import resvgWasm from '@resvg/resvg-wasm/index_bg.wasm';
import notoSansRegular from '@expo-google-fonts/noto-sans/400Regular/NotoSans_400Regular.ttf';
import notoSansBold from '@expo-google-fonts/noto-sans/700Bold/NotoSans_700Bold.ttf';
import type { ToolContent } from './mdzToolHandlers';

/** Image types an image block can carry and the model can see. */
const VIEWABLE_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

/** SVG source longer than this is cut off in the text block (the PNG is still complete). */
export const MAX_SVG_SOURCE_CHARS = 64 * 1024;

/** Longest side of a rendered SVG, in pixels. Small SVGs are scaled up to MIN, large ones down to MAX. */
export const MIN_RENDER_SIDE = 800;
export const MAX_RENDER_SIDE = 1568;

const FONT_FAMILY = 'Noto Sans';

let wasmReady: Promise<void> | undefined;

function initRenderer(): Promise<void> {
  // Loaded on the first SVG only, so servers that never render pay nothing.
  wasmReady ??= initWasm(resvgWasm);
  return wasmReady;
}

export interface SvgRendering {
  png: Uint8Array;
  width: number;
  height: number;
  /** The SVG's own size, before scaling. */
  sourceWidth: number;
  sourceHeight: number;
}

/** Renders SVG source to PNG. Throws if the SVG can't be parsed or has no size. */
export async function renderSvgToPng(svg: string): Promise<SvgRendering> {
  await initRenderer();
  const font = {
    fontBuffers: [notoSansRegular, notoSansBold],
    defaultFontFamily: FONT_FAMILY,
    sansSerifFamily: FONT_FAMILY,
    serifFamily: FONT_FAMILY,
    monospaceFamily: FONT_FAMILY,
    cursiveFamily: FONT_FAMILY,
    fantasyFamily: FONT_FAMILY,
  };

  const probe = new Resvg(svg, { font });
  const sourceWidth = probe.width;
  const sourceHeight = probe.height;
  probe.free();
  if (!(sourceWidth > 0 && sourceHeight > 0)) {
    throw new Error('the SVG has no width or height');
  }

  const longest = Math.max(sourceWidth, sourceHeight);
  const target = Math.min(Math.max(longest, MIN_RENDER_SIDE), MAX_RENDER_SIDE);
  const fitTo =
    sourceWidth >= sourceHeight
      ? ({ mode: 'width', value: Math.round(target) } as const)
      : ({ mode: 'height', value: Math.round(target) } as const);

  // White background: transparent SVGs with dark strokes are unreadable on a dark viewer.
  const resvg = new Resvg(svg, { font, fitTo, background: 'white' });
  try {
    const image = resvg.render();
    try {
      return { png: image.asPng(), width: image.width, height: image.height, sourceWidth, sourceHeight };
    } finally {
      image.free();
    }
  } finally {
    resvg.free();
  }
}

/**
 * The content blocks for one image entry. Viewable types come back as a single image
 * block; SVG as source text plus a PNG; other types as a text note.
 */
export async function imageEntryContent(entryPath: string, mimeType: string, bytes: Uint8Array): Promise<ToolContent[]> {
  if (VIEWABLE_MIME_TYPES.has(mimeType)) {
    return [{ type: 'image', data: Buffer.from(bytes).toString('base64'), mimeType }];
  }

  if (mimeType === 'image/svg+xml') {
    const source = Buffer.from(bytes).toString('utf8');
    const truncated = source.length > MAX_SVG_SOURCE_CHARS;
    const shownSource = truncated ? source.slice(0, MAX_SVG_SOURCE_CHARS) : source;
    const content: ToolContent[] = [];

    let renderNote: string;
    let rendering: SvgRendering | undefined;
    try {
      rendering = await renderSvgToPng(source);
      renderNote = `A PNG rendering follows (${rendering.width}x${rendering.height} px, from ${round(rendering.sourceWidth)}x${round(rendering.sourceHeight)}; text drawn in ${FONT_FAMILY} whatever font the SVG names).`;
    } catch (error) {
      renderNote = `It could not be rendered to PNG (${error instanceof Error ? error.message : String(error)}), so only the source is returned.`;
    }

    const truncationNote = truncated
      ? ` The source is ${source.length} characters; the first ${MAX_SVG_SOURCE_CHARS} are shown. Use mdz_read_text for all of it.`
      : '';
    content.push({
      type: 'text',
      text: `SVG source of ${entryPath}. ${renderNote}${truncationNote}\n\n${shownSource}`,
    });
    if (rendering) {
      content.push({ type: 'image', data: Buffer.from(rendering.png).toString('base64'), mimeType: 'image/png' });
    }
    return content;
  }

  return [
    {
      type: 'text',
      text: `${entryPath} is ${mimeType} (${bytes.byteLength} bytes). This server can't return that format as a viewable image, so no image is included.`,
    },
  ];
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
