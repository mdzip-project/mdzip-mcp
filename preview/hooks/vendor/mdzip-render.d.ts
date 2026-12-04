// Types for mdzip-render.js: @mdzip/core-js 2.2.1 and renderMdzPage from
// @mdzip/renderer 0.2.0 (its /page entry), bundled into one file.
export * from './mdzip-core.js'

export interface MdzipPageAsset {
  archivePath: string
  fileName: string
  path: string
  url: string
  bytes: Uint8Array
}

export interface MdzipPage {
  title: string | null
  description: string | null
  entryPoint: string
  /** The document's HTML: the page body, without `<html>`, `<head>` or a style sheet. */
  html: string
  assets: MdzipPageAsset[]
}

export interface MdzipPageOptions {
  /** false skips the DOMPurify pass, which needs a DOM a mod doesn't have. */
  sanitize?: boolean
  assetDir?: string
  /** The address the page uses for a picture, in place of `<assetDir>/<fileName>`. */
  assetUrl?: (fileName: string, asset: Omit<MdzipPageAsset, 'url'>) => string
  inlineImages?: boolean
  inlineLinkedSvg?: boolean
  externalLinks?: 'same-tab' | 'new-tab'
  onWarning?: (message: string) => void
}

export declare function renderMdzPage(source: Uint8Array | ArrayBuffer, options?: MdzipPageOptions): Promise<MdzipPage>
