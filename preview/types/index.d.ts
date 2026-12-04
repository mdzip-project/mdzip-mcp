/** What the preview pane shows: a folder to pick from, or an archive's document or picture. */
export type PreviewView = {
  /** The folder being browsed, absolute; also where "← Folder" goes back to from a file. */
  folder: string
  /** The .mdz file shown, absolute; null while browsing the folder. */
  path: string | null
  /** The Markdown entry shown; null means the archive's entry point. */
  doc: string | null
  /** A picture entry shown on its own, over the document; null for none. */
  picture: string | null
}

declare module 'claude-code' {
  interface PluginState {
    'mdzip-preview': { view: Shaped<PreviewView | null> }
  }
}
