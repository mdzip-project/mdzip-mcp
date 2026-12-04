import { type MdzLinkHost, type MdzLinkTarget, type MdzLinkUse } from './spec.js';
type MdzCoreZipAsyncKind = 'text' | 'base64' | 'arraybuffer';
/** Most entries an archive may have. */
export declare const MDZ_MAX_ENTRIES = 100000;
/** Largest uncompressed size of one entry, in bytes (1 GiB). */
export declare const MDZ_MAX_ENTRY_UNCOMPRESSED_BYTES: number;
/** Largest total uncompressed size of all entries, in bytes (4 GiB). */
export declare const MDZ_MAX_TOTAL_UNCOMPRESSED_BYTES: number;
/** Highest uncompressed-to-compressed ratio of an entry larger than 1 MiB. */
export declare const MDZ_MAX_COMPRESSION_RATIO = 1000;
/**
 * Binary input accepted for opening an existing `.mdz` archive.
 */
export type MdzCoreArchiveBinary = Blob | ArrayBuffer | Uint8Array;
/**
 * Content input accepted when mutating archive entries.
 *
 * String values are written as UTF-8 text; binary values are written as raw bytes.
 */
export type MdzArchiveMutationInput = File | Blob | ArrayBuffer | Uint8Array | string;
interface ZipEntry {
    name: string;
    dir: boolean;
    /** Unix mode from the external attributes when the entry was made on Unix (JSZip), else null/undefined. */
    unixPermissions?: number | null;
    async(kind: MdzCoreZipAsyncKind): Promise<string | ArrayBuffer>;
}
interface ZipLike {
    files: Record<string, ZipEntry>;
}
interface ZipFactoryLike {
    loadAsync(data: MdzCoreArchiveBinary): Promise<ZipLike>;
}
interface ZipWriterLike {
    file(path: string, data: string | ArrayBuffer | Uint8Array): void;
    generateAsync(options: {
        type: 'blob';
        compression: 'DEFLATE';
        compressionOptions: {
            level: number;
        };
    }, onUpdate?: (metadata: MdzZipGenerateMetadata) => void): Promise<Blob>;
}
interface ZipWriterFactoryLike {
    create(): ZipWriterLike;
}
interface MdzZipGenerateMetadata {
    percent: number;
    currentFile?: string | null;
}
/**
 * Author/contact metadata used by manifest fields.
 */
export interface MdzManifestAuthor {
    /** Human-readable display name. */
    name?: string;
    /** Optional contact email address. */
    email?: string;
    /** Optional author profile/home URL. */
    url?: string;
}
/**
 * Identity metadata used by timestamp `by` blocks.
 */
export interface MdzManifestBy {
    /** Display name for creator/modifier attribution. */
    name?: string;
    /** Optional contact email address. */
    email?: string;
    /** Optional profile/home URL. */
    url?: string;
}
/**
 * Object-form timestamp metadata used by draft 1.0.x manifests.
 */
export interface MdzManifestTimestampObject {
    /** ISO-8601 timestamp value. */
    when: string;
    /** Optional identity metadata for who performed the action. */
    by?: MdzManifestBy;
}
/**
 * Specification compatibility metadata for the archive manifest.
 */
export interface MdzManifestSpec {
    /** Spec identifier (for example `mdzip-spec`). */
    name?: string;
    /** Target spec version string (semver). */
    version?: string;
}
/**
 * Producer metadata node describing an app/core identity.
 */
export interface MdzManifestProducerNode {
    /** Producer display name. */
    name?: string;
    /** Producer version string. */
    version?: string;
    /** Producer homepage/repository URL. */
    url?: string;
}
/**
 * Producer metadata grouping for application and reusable core.
 */
export interface MdzManifestProducer {
    /** Top-level application/tool metadata. */
    application?: MdzManifestProducerNode;
    /** Reusable core/runtime metadata used by the producer app. */
    core?: MdzManifestProducerNode;
}
/**
 * Optional file-map entry used when source files are remapped during packaging.
 */
export interface MdzManifestFileMapEntry {
    /** Final archive-relative path after normalization/sanitization. */
    path: string;
    /** Original source-relative path before remapping. */
    originalPath: string;
    /** Human-friendly title derived from file name/source. */
    title: string;
}
/**
 * Supported archive interpretation modes defined by the spec.
 */
export type MdzManifestMode = 'document' | 'project';
/**
 * Parsed shape of `manifest.json` as supported by this library.
 *
 * Includes current fields plus legacy draft compatibility fields.
 */
export interface MdzManifest {
    /** Legacy pre-`spec.version` manifest version field. */
    mdz?: string;
    /** Specification compatibility metadata. */
    spec?: MdzManifestSpec;
    /** Producer provenance metadata. */
    producer?: MdzManifestProducer;
    /** Primary author attribution metadata. */
    author?: MdzManifestAuthor;
    /** Human-readable document title. */
    title?: string;
    /** Archive interpretation mode. */
    mode?: MdzManifestMode;
    /** Primary Markdown entry path, archive-relative. */
    entryPoint?: string | null;
    /** Natural language tag (for example `en`, `fr-CA`). */
    language?: string | null;
    /** Legacy plural author field retained for compatibility. */
    authors?: MdzManifestAuthor[] | null;
    /** Short document summary/description. */
    description?: string | null;
    /** Document version (not spec version). */
    version?: string | null;
    /** Creation timestamp (string or draft object form). */
    created?: string | MdzManifestTimestampObject;
    /** Last-modified timestamp (string or draft object form). */
    modified?: string | MdzManifestTimestampObject;
    /** SPDX ID or license URL. */
    license?: string;
    /** Keyword list used for cataloging/search. */
    keywords?: string[];
    /** Archive-relative cover asset path. */
    cover?: string;
    /** Optional file-map metadata generated during packing. */
    files?: MdzManifestFileMapEntry[];
}
/**
 * Best-effort archive generation progress from the underlying ZIP writer.
 */
export interface MdzPackProgress {
    /** Completion percentage reported by the ZIP writer. */
    percent: number;
    /** Archive-relative path currently being processed, when available. */
    currentFile?: string;
}
/**
 * Packaging options used by {@link MdzPackagerCore.buildArchive}.
 */
export interface MdzPackOptions {
    /** Generate `index.md` when no unambiguous entry point exists. */
    createIndex: boolean;
    /** Enable path sanitization and include manifest file-map metadata. */
    mapFiles: boolean;
    /** Glob filters that determine which input files are included. */
    filters: string[];
    /** Optional manifest title override. */
    title?: string | null;
    /** Optional archive interpretation mode. */
    mode?: MdzManifestMode | null;
    /** Optional manifest entry point override. */
    entryPoint?: string | null;
    /** Optional language tag override. */
    language?: string | null;
    /** Optional single-author display name. */
    author?: string | null;
    /** Optional manifest description override. */
    description?: string | null;
    /** Optional document version field value. */
    docVersion?: string | null;
    /**
     * The app writing the archive, recorded as `producer.application` (§6.2), e.g.
     * `{ name: 'My Editor', version: '1.2.0', url: 'https://example.com' }`. This library is
     * always recorded as `producer.core`.
     */
    application?: MdzManifestProducerNode | null;
    /** Optional callback for compression/archive assembly progress. */
    onProgress?: (progress: MdzPackProgress) => void;
}
/**
 * Single source file candidate for packaging.
 */
export interface MdzPackInputFile {
    /** Source-relative path used as the archive path candidate. */
    path: string;
    /** Browser `File` source for binary/text loading. */
    file?: File;
    /** Direct binary source when not providing `file`. */
    data?: ArrayBuffer | Uint8Array | Blob;
    /** Direct text source when not providing `file`. */
    text?: string;
}
/**
 * Internal/returned representation of a file selected for archive output.
 */
export interface MdzSelectedFile {
    /** Final archive-relative output path. */
    archivePath: string;
    /** Original source path before remapping/sanitization. */
    originalPath: string;
    /** Original `File` input when provided. */
    file?: File;
    /** In-memory binary content when provided/generated. */
    data?: ArrayBuffer | Uint8Array | Blob;
    /** In-memory text content when provided/generated. */
    text?: string;
}
/**
 * Non-fatal packaging warnings and counters produced during archive build.
 */
export interface MdzPackWarnings {
    /** Count of source paths that failed strict archive path validation. */
    invalidPathCount: number;
    /** Count of paths that were sanitized and remapped. */
    sanitizedPathCount: number;
    /** Breakdown of skipped files by reason key. */
    skippedByReason: Record<string, number>;
    /** Advisory packaging warnings for callers to surface to users. */
    messages?: string[];
    /** True when no entry point could be resolved at build completion. */
    unresolvedEntry: boolean;
}
/**
 * Result object returned by archive build operations.
 */
export interface MdzPackBuildResult {
    /** Final archive blob payload. */
    blob: Blob;
    /** Manifest written to archive, when present. */
    manifest: MdzManifest | null;
    /** Resolved primary entry path (or `null`). */
    resolvedEntryPoint: string | null;
    /** All file paths written into the archive. */
    archivePaths: string[];
    /** Detailed selection list for included/generated files. */
    selected: MdzSelectedFile[];
    /** Packaging warnings/counters. */
    warnings: MdzPackWarnings;
}
/**
 * Conformance validation summary for an archive.
 */
export interface MdzValidationResult {
    /** True when no validation errors were found. */
    isValid: boolean;
    /** Fatal/non-conformant issues discovered during validation. */
    errors: string[];
    /** Non-fatal advisory findings discovered during validation. */
    warnings: string[];
}
/**
 * Controls for {@link MdzArchiveCore.validate}.
 */
export interface MdzValidateOptions {
    /**
     * Also check that every image a Markdown document uses is in the archive (a warning per
     * missing image). This reads every Markdown file, so it costs time on large archives.
     * Default `true`. `openWorkspace()` skips it so documents can stay unread until opened.
     */
    checkImages?: boolean;
}
/**
 * Compact validation state for UI save/status indicators.
 */
export type MdzValidationStatus = 'valid' | 'warning' | 'error';
/**
 * Result object returned by archive mutation operations.
 */
export interface MdzArchiveMutationResult {
    /** New archive blob generated after mutation. */
    blob: Blob;
    /** Parsed manifest after mutation, when present. */
    manifest: MdzManifest | null;
    /** Resolved primary entry path after mutation, if any. */
    resolvedEntryPoint: string | null;
    /** Archive file paths present after mutation. */
    archivePaths: string[];
}
/**
 * One file write applied by {@link MdzArchiveCore.updateFiles}.
 */
export interface MdzArchiveWriteSpec {
    /** Archive-relative entry path. Replaces any existing entry with the same path (case-sensitive, after NFC normalization). */
    path: string;
    /** Entry content. Strings are written as UTF-8 text with normalized line endings for text files. */
    content: MdzArchiveMutationInput;
}
/**
 * Controls for {@link MdzArchiveCore.updateFiles}.
 */
export interface MdzUpdateFilesOptions {
    /**
     * Replacement manifest object written as `manifest.json` (validated and
     * timestamp-stamped). When omitted, the archive's existing manifest is
     * refreshed in place, keeping every field it has (§6.3); an archive with no
     * manifest gets one. Ignored when `writes` already targets `manifest.json`.
     */
    manifest?: MdzManifest | null;
    /**
     * Remove symbolic link entries (see {@link MdzArchiveCore.listSpecialFiles}).
     * By default they are kept byte-for-byte, so the archive stays as
     * non-conforming as it was (§4) and `validate()` keeps reporting them; pass
     * `true` when the user agrees to remove them (§14.1). Writing a file at the
     * same path also replaces a link.
     */
    dropSpecialFiles?: boolean;
}
/**
 * Controls archive path/entry listing output.
 */
export interface MdzArchiveListOptions {
    /** Include directory entries. Defaults to `false`. */
    includeDirectories?: boolean;
    /** Normalize paths via `normalizePath`. Defaults to `true`. */
    normalize?: boolean;
    /** Sort output paths case-insensitively. Defaults to `true`. */
    sort?: boolean;
}
/**
 * Metadata for one archive entry returned by `listEntries`.
 */
export interface MdzArchiveEntryInfo {
    /** Archive-relative path. */
    path: string;
    /** Uncompressed entry size when available from ZIP metadata. */
    byteSize?: number;
    /** True when entry extension is Markdown. */
    isMarkdown: boolean;
    /** True when entry extension is known image type. */
    isImage: boolean;
    /** True when entry is a directory. */
    isDirectory: boolean;
}
/**
 * Optional controls for orphaned-asset analysis.
 */
export interface MdzOrphanedAssetsOptions {
    /**
     * Markdown scan mode.
     * - `entrypoint`: scan only the resolved/selected entry point (default)
     * - `all-markdown`: scan all Markdown files in archive
     */
    scanMode?: 'entrypoint' | 'all-markdown';
    /** Optional explicit markdown entry path to scan for `entrypoint` mode. */
    entryPoint?: string;
}
/**
 * One unresolved or ignored image reference observed during scan.
 */
export interface MdzOrphanedAssetReferenceIssue {
    /** Markdown file where the reference was found. */
    sourcePath: string;
    /** Raw reference value from Markdown. */
    reference: string;
    /** Normalized reason for why the reference was not counted. */
    reason: 'unsupported-scheme' | 'invalid-path' | 'not-found' | 'not-asset';
}
/**
 * Result for orphaned image analysis.
 */
export interface MdzOrphanedAssetsResult {
    /** Markdown files scanned for references. */
    scannedMarkdownPaths: string[];
    /** All image-asset paths in archive considered by v1 analysis. */
    assetPaths: string[];
    /** Asset paths referenced by scanned markdown and/or manifest cover. */
    referencedAssetPaths: string[];
    /** Asset paths not referenced by scanned markdown/cover. */
    orphanedAssetPaths: string[];
    /** References that could not be counted as valid image asset references. */
    unresolvedReferences: MdzOrphanedAssetReferenceIssue[];
}
/**
 * Asset classification used by normalized workspace models.
 */
export type MdzWorkspaceAssetKind = 'image' | 'audio' | 'video' | 'font' | 'data' | 'other';
/**
 * Options for opening an archive as an app-friendly workspace.
 */
export interface MdzOpenWorkspaceOptions {
    /** Include orphaned image analysis in the returned workspace. Defaults to `false`. */
    includeOrphanedAssetAnalysis?: boolean;
    /** Scan mode used when orphaned analysis is enabled. Defaults to `entrypoint`. */
    orphanedAssetScanMode?: 'entrypoint' | 'all-markdown';
    /** Include lazy `readBytes` and `readDataUri` functions on assets. Defaults to `true`. */
    includeLazyAssetReaders?: boolean;
    /**
     * When `true`, non-entry-point documents are opened with `text = ''` and a
     * `readText` lazy reader instead of being read eagerly. The entry-point document
     * is always read eagerly so the initial view renders without a round-trip.
     * Defaults to `false`.
     */
    includeLazyDocumentReaders?: boolean;
}
/**
 * One Markdown document in an opened workspace.
 */
export interface MdzWorkspaceDocument {
    /** Archive-relative document path. */
    path: string;
    /** Human-readable title for app navigation. */
    title: string;
    /**
     * UTF-8 Markdown source text. Empty string when `includeLazyDocumentReaders`
     * was enabled and this document has not yet been read â€” call `readText()` first.
     */
    text: string;
    /** True when this document is the resolved archive entry point. */
    isEntryPoint: boolean;
    /**
     * Present only when `includeLazyDocumentReaders` is enabled and the document
     * text has not yet been read eagerly. Consumers should populate `text` from the
     * result and delete this function so subsequent reads are served from memory.
     */
    readText?: () => Promise<string>;
    /**
     * True when the document was opened lazily and `text` has not been
     * materialized yet. Unlike `readText`, this flag survives serialization
     * boundaries (structured clone, JSON, `postMessage`), so the far side can
     * distinguish a dropped `readText` closure from a genuinely empty document.
     * Consumers that materialize `text` should clear this flag together with
     * `readText`.
     */
    isLazy?: boolean;
}
/**
 * One non-Markdown, non-manifest asset in an opened workspace.
 */
export interface MdzWorkspaceAsset {
    /** Archive-relative asset path. */
    path: string;
    /** Base file name. */
    fileName: string;
    /** Asset byte length. */
    byteSize: number;
    /** Inferred MIME type. */
    mimeType: string;
    /** Broad asset kind inferred from MIME type/extension. */
    kind: MdzWorkspaceAssetKind;
    /** True when common browser preview surfaces can display the asset. */
    isPreviewable: boolean;
    /** Optional in-memory bytes used by buildWorkspace/import flows. */
    bytes?: ArrayBuffer | Uint8Array | Blob;
    /** Lazy byte reader for archives opened through `openWorkspace`. */
    readBytes?: () => Promise<Uint8Array>;
    /** Lazy data-URI reader for previewable assets. */
    readDataUri?: () => Promise<string>;
}
/**
 * Normalized archive workspace for app shells and editor hosts.
 */
export interface MdzWorkspace {
    /** Manifest title, or `null` when unavailable. */
    title: string | null;
    /** Resolved archive interpretation mode. */
    mode: MdzManifestMode;
    /** Parsed manifest when present and valid. */
    manifest: MdzManifest | null;
    /** Resolved primary Markdown entry path, or `null` when unresolved. */
    entryPoint: string | null;
    /** All Markdown documents in archive path order. */
    documents: MdzWorkspaceDocument[];
    /** All non-Markdown, non-manifest assets in archive path order. */
    assets: MdzWorkspaceAsset[];
    /** Archive validation summary. */
    validation: MdzValidationResult;
    /** Optional orphaned image analysis. */
    orphanedAssets?: MdzOrphanedAssetsResult;
}
/**
 * App-safe manifest metadata fields.
 */
export interface MdzManifestEditableMetadata {
    title?: string | null;
    author?: MdzManifestAuthor | string | null;
    description?: string | null;
    keywords?: string[] | null;
    language?: string | null;
    license?: string | null;
    version?: string | null;
    cover?: string | null;
}
/**
 * Spec-managed manifest fields apps should normally avoid free-form editing.
 */
export interface MdzManifestReservedFields {
    spec?: MdzManifestSpec;
    producer?: MdzManifestProducer;
    created?: string | MdzManifestTimestampObject;
    modified?: string | MdzManifestTimestampObject;
    entryPoint?: string | null;
    mode?: MdzManifestMode;
    files?: MdzManifestFileMapEntry[];
}
/**
 * Options for canonical manifest creation and updates.
 */
export interface MdzManifestUpdateOptions {
    /** Set `created` when creating a new manifest. Defaults to `true`. */
    setCreatedIfMissing?: boolean;
    /** Refresh `modified`. Defaults to `true`. */
    refreshModified?: boolean;
}
/**
 * Options for building an archive from a normalized workspace.
 */
export interface MdzBuildWorkspaceOptions {
    /** Fallback root/source label. Defaults to workspace title or `MDZip Workspace`. */
    rootName?: string;
    /** Optional manifest metadata updates applied before packaging. */
    metadata?: MdzManifestEditableMetadata;
    /** Optional title override. */
    title?: string | null;
    /** Optional mode override. */
    mode?: MdzManifestMode | null;
    /** Optional entry point override. */
    entryPoint?: string | null;
    /** The app writing the archive, recorded as `producer.application` (see `MdzPackOptions.application`). */
    application?: MdzManifestProducerNode | null;
}
/**
 * Generic archive path tree node for navigation UIs.
 */
export interface MdzPathTreeNode {
    /** Node display name. */
    name: string;
    /** Archive-relative path. */
    path: string;
    /** True for inferred folder nodes. */
    isDirectory: boolean;
    /** Child nodes for directory entries. */
    children: MdzPathTreeNode[];
}
/**
 * Extension-to-MIME map for common image assets in MDZip archives.
 */
export declare const MDZ_IMAGE_MIME_TYPES: Record<string, string>;
/**
 * Core archive reader/validator/mutator for `.mdz` files.
 */
export declare class MdzArchiveCore {
    private readonly zip;
    private readonly rawBytes?;
    /**
     * Public image MIME map for consumers.
     */
    static readonly IMAGE_MIME_TYPES: Record<string, string>;
    private static readonly SUPPORTED_MDZ_MAJOR;
    private static readonly SUPPORTED_MODES;
    private static readonly MARKDOWN_IMAGE_REF_RE;
    private static readonly HTML_IMG_SRC_RE;
    private static readonly entriesCache;
    private static readonly manifestCache;
    private static readonly manifestIssuesCache;
    private entryByteSizes;
    /**
     * Creates an archive wrapper around a previously loaded ZIP object.
     *
     * @param zip - Loaded zip-like structure containing archive entries.
     * @param rawBytes - Original archive bytes, kept to lazily derive per-entry
     *   uncompressed sizes on first {@link listEntries} call instead of eagerly
     *   rescanning the central directory on every `open()`.
     */
    constructor(zip: ZipLike, rawBytes?: Uint8Array | undefined);
    /**
     * Opens archive binary data and returns a core archive instance.
     *
     * @param input - Raw archive bytes.
     * @param zipFactory - Optional custom zip loader.
     */
    static open(input: MdzCoreArchiveBinary, zipFactory?: ZipFactoryLike): Promise<MdzArchiveCore>;
    /** Runs a ZIP load, reporting a container JSZip can't read as `ERR_ZIP_INVALID` (§4, §16.5). */
    private static loadOrThrowZipInvalid;
    private static checkEntryCount;
    /**
     * Rejects an archive whose declared sizes exceed the built-in limits (`ERR_LIMIT_EXCEEDED`, §13.1),
     * before anything is decompressed. Actual sizes are checked again on every read, since declared
     * sizes can lie.
     */
    private static checkResourceLimits;
    /**
     * The central directory governs (§4): every entry it lists must be one JSZip exposes, and no two
     * may share data. Otherwise entries would be hidden silently (`ERR_ZIP_INVALID`).
     */
    private static checkCentralDirectoryVisible;
    /** Rejects NFC-duplicate entries and files that are also directories (§5.4, §13.1): never picks one. */
    private static checkEntryNames;
    /**
     * Lazily derives per-entry uncompressed sizes from the raw archive bytes,
     * memoizing the result so the central-directory scan runs at most once.
     */
    private getEntryByteSizes;
    /**
     * Convenience helper to open and validate an archive in one call.
     *
     * @param input - Raw archive bytes.
     * @param zipFactory - Optional custom zip loader.
     * @param options - Validation controls (see {@link MdzValidateOptions}).
     */
    static validate(input: MdzCoreArchiveBinary, zipFactory?: ZipFactoryLike, options?: MdzValidateOptions): Promise<MdzValidationResult>;
    /**
     * Adds or replaces an archive entry and returns a newly generated archive blob.
     *
     * Also validates entry-point integrity and refreshes manifest metadata when present.
     *
     * @param input - Existing archive bytes.
     * @param archiveEntryPath - Archive-relative destination path.
     * @param content - New entry content.
     */
    static addFile(input: MdzCoreArchiveBinary, archiveEntryPath: string, content: MdzArchiveMutationInput): Promise<MdzArchiveMutationResult>;
    /**
     * Removes an archive entry and returns a newly generated archive blob.
     *
     * Also validates entry-point integrity and refreshes manifest metadata when present.
     *
     * @param input - Existing archive bytes.
     * @param archiveEntryPath - Archive-relative path to remove.
     */
    static removeFile(input: MdzCoreArchiveBinary, archiveEntryPath: string): Promise<MdzArchiveMutationResult>;
    /**
     * Removes multiple archive entries in one mutation operation.
     *
     * @param input - Existing archive bytes.
     * @param archiveEntryPaths - Archive-relative paths to remove.
     */
    static removeFiles(input: MdzCoreArchiveBinary, archiveEntryPaths: string[]): Promise<MdzArchiveMutationResult>;
    /**
     * Applies multiple entry writes and removals in one mutation, patching the
     * archive at the byte level.
     *
     * Unchanged entries are copied verbatim â€” their compressed data is never
     * decompressed or recompressed â€” so mutations cost milliseconds instead of
     * many seconds on a 100MB+ archive. Only new or replaced entries are
     * compressed. {@link addFile}, {@link removeFile}, and {@link removeFiles}
     * delegate here. Falls back to a full JSZip rebuild when the source archive
     * uses features the patcher does not support (ZIP64, encryption, non-UTF-8
     * names).
     *
     * Matches the semantics of the single-entry mutation helpers: paths are
     * validated, removals must exist, entry-point integrity is enforced, and the
     * manifest (existing or provided via `options.manifest`) is refreshed and
     * rewritten.
     *
     * @param input - Existing archive bytes.
     * @param writes - Entries to add or replace.
     * @param removals - Entry paths to remove.
     * @param options - Manifest override controls.
     */
    static updateFiles(input: MdzCoreArchiveBinary, writes: MdzArchiveWriteSpec[], removals?: string[], options?: MdzUpdateFilesOptions): Promise<MdzArchiveMutationResult>;
    private static readArchiveInputBytes;
    /**
     * Rewrites archive bytes by copying unchanged entries' raw compressed data
     * and appending freshly compressed data for written entries.
     *
     * Throws `ERR_ZIP_UNSUPPORTED` for archives the copier cannot handle
     * losslessly: ZIP64, encrypted entries, multi-disk archives, and non-UTF-8
     * entry names.
     */
    private static patchArchiveBytes;
    private static parseRawZipEntries;
    private static isStoredAssetPath;
    /**
     * Was implemented via the browser's native `CompressionStream('deflate-raw')`
     * (a fresh Blob+stream pipeline per call) until 2026-08-19: in a real VS Code
     * webview (Electron/Chromium), each call carried a large, apparently fixed
     * per-invocation overhead (~2+ seconds, confirmed via direct timing) —
     * invisible in Node/jsdom, where `CompressionStream` doesn't exist and this
     * silently no-op'd via the `undefined` check this used to have. On an
     * 11-file archive that added up to ~24 real seconds building a single 88KB
     * `.mdz`. `fflate`'s `deflateRawSync` is synchronous pure JS (no Streams API,
     * no per-call environment-specific overhead), works identically in Node and
     * the browser, and needs no feature-detection fallback.
     */
    private static deflateRawBytes;
    private static crc32Table;
    private static crc32;
    private static toDosDateTime;
    /**
     * Finds orphaned image assets in an archive.
     *
     * @param input - Existing archive bytes.
     * @param options - Scan options.
     */
    static findOrphanedAssets(input: MdzCoreArchiveBinary, options?: MdzOrphanedAssetsOptions): Promise<MdzOrphanedAssetsResult>;
    /**
     * Opens archive binary data and returns an app-friendly normalized workspace model.
     *
     * @param input - Raw archive bytes.
     * @param options - Workspace open controls.
     * @param zipFactory - Optional custom zip loader.
     */
    static openWorkspace(input: MdzCoreArchiveBinary, options?: MdzOpenWorkspaceOptions, zipFactory?: ZipFactoryLike): Promise<MdzWorkspace>;
    private static getDefaultZipFactory;
    private static loadZip;
    /**
     * Normalizes path separators and strips leading slashes.
     *
     * @param path - Any input path.
     */
    static normalizePath(path: string): string;
    /**
     * Returns true if the provided path looks like a Markdown document path.
     *
     * @param path - Archive-relative path.
     */
    static isMarkdownFile(path: string): boolean;
    /** Support file names (spec 1.2.0 §5.5), compared ASCII case-insensitively, with .md or .markdown. */
    static readonly SUPPORT_FILE_NAMES: readonly string[];
    /** Lowercases A–Z only — never locale-aware (spec 1.2.0 §5.4.1; Turkish rules turn LICENSE into lıcense). */
    static asciiLower(text: string): string;
    /**
     * Returns true for a root-level support file (spec 1.2.0 §5.5): README, AGENTS, LICENSE,
     * CHANGELOG or CONTRIBUTING, with a .md or .markdown extension. Support files are set aside
     * when choosing the entry point from root-level Markdown files.
     */
    static isSupportFile(path: string): boolean;
    /** Path equality per spec 1.2.0 §5.4.1: case-sensitive, after Unicode NFC normalization. */
    static samePath(a: string, b: string): boolean;
    /**
     * Why a manifest `entryPoint` value isn't a valid entry point path (spec 1.2.0 §5.5), or null.
     * Valid: a non-empty string, a relative archive path (§5.4), naming a file (no trailing `/`),
     * with a .md/.markdown extension. A single leading `./` is allowed.
     */
    static entryPointError(value: unknown): string | null;
    /**
     * Resolves the entry point per spec 1.2.0 §5.5, throwing a coded error when there is none:
     *
     * 1. A manifest `entryPoint`, matched case-sensitively after NFC normalization. An invalid
     *    value throws `ERR_ENTRYPOINT_INVALID`; a valid one that matches no entry throws
     *    `ERR_ENTRYPOINT_MISSING`. Neither falls back to the rules below.
     * 2. `index.md` at the root.
     * 3. The single root-level Markdown file once support files are set aside; or, if every
     *    root-level Markdown file is a support file and there is exactly one, that file.
     * 4. Otherwise `ERR_ENTRYPOINT_UNRESOLVED`.
     *
     * @param archivePaths - File paths in the archive (directories are ignored).
     * @param manifest - Parsed manifest, or null.
     * @returns The matching path as stored in the archive.
     */
    static resolveEntryPointStrict(archivePaths: readonly string[], manifest?: {
        entryPoint?: unknown;
    } | null): string;
    /**
     * Infers a MIME type from an archive path.
     *
     * @param path - Archive-relative path.
     * @param fallbackMime - MIME type used when extension is unknown.
     */
    static inferMimeType(path: string, fallbackMime?: string): string;
    /**
     * Classifies an asset using path extension and MIME type.
     *
     * @param path - Archive-relative path.
     * @param mimeType - Optional known MIME type.
     */
    static classifyAssetKind(path: string, mimeType?: string): MdzWorkspaceAssetKind;
    /**
     * Returns true when common browser surfaces can preview this asset.
     *
     * @param path - Archive-relative path.
     * @param mimeType - Optional known MIME type.
     */
    static isPreviewableAsset(path: string, mimeType?: string): boolean;
    /**
     * Converts validation details into a compact status.
     *
     * @param result - Validation result.
     */
    static getValidationStatus(result: MdzValidationResult): MdzValidationStatus;
    /**
     * Returns a case-insensitive, normalized archive path sort.
     *
     * @param paths - Archive-relative paths.
     */
    static sortArchivePaths(paths: string[]): string[];
    /**
     * Returns the archive-relative directory name for a path.
     *
     * @param path - Archive-relative path.
     */
    static dirname(path: string): string;
    /**
     * Returns the final path segment for an archive-relative path.
     *
     * @param path - Archive-relative path.
     */
    static basename(path: string): string;
    /**
     * Builds a generic inferred folder tree from archive-relative paths.
     *
     * @param paths - Archive-relative paths.
     */
    static buildPathTree(paths: string[]): MdzPathTreeNode[];
    /**
     * Validates archive path constraints.
     *
     * @param path - Archive-relative path.
     * @returns `null` when valid, otherwise a short reason string.
     */
    static validateArchivePath(path: string): string | null;
    /** Short reasons returned by {@link validateArchivePath}, by spec error code. */
    private static readonly PATH_PROBLEM_REASONS;
    /**
     * Why `path` isn't a valid archive entry path (§5.4) as a spec error code and message, or null.
     * A trailing `/` marks a directory entry.
     */
    static pathProblem(path: string): {
        code: string;
        message: string;
    } | null;
    private static dirOf;
    /**
     * Resolves a relative Markdown link target against an archive base path.
     *
     * Query/hash fragments are stripped and traversal beyond archive root is rejected.
     *
     * @param base - Referencing file path.
     * @param relative - Relative target path from markdown/link source.
     */
    static resolvePath(base: string, relative: string): string;
    /**
     * Finds an archive entry by path: case-sensitive, after Unicode NFC normalization (§5.4.1).
     * Symbolic link entries are never returned (§13.1); see {@link listSpecialFiles}.
     *
     * @param path - Archive-relative path.
     */
    findEntry(path: string): ZipEntry | null;
    /**
     * The stored path of an entry whose name differs from `path` only in case, for reporting a
     * failed lookup ("did you mean ...?", §5.4.1). Never use it to open the entry.
     *
     * @param path - Archive-relative path that wasn't found.
     */
    findCaseOnlyMatch(path: string): string | null;
    /**
     * Symbolic link entries (and other special files) in the archive. They are not listed by
     * {@link listPaths}, can't be read and are never followed (§4, §13.1); `validate()` reports
     * them. Mutations keep them unless `dropSpecialFiles` is set.
     */
    listSpecialFiles(): string[];
    /**
     * Resolves a Markdown link written in `document` (§9.3–9.6). Without a `host`, only links inside
     * this archive resolve; links that leave it are `unresolved` with reason `no-host-location`
     * (pass a host that knows the archive's location and its neighbours to follow them).
     *
     * @param document - Archive path of the document containing the link.
     * @param link - The link destination as written.
     * @param host - Optional host model; this archive is addressed as `host` path `archivePath`.
     * @param options - `archivePath` (this archive's host path, default `archive.mdz`) and `use`.
     */
    resolveLink(document: string, link: string, host?: MdzLinkHost, options?: {
        archivePath?: string;
        use?: MdzLinkUse;
    }): MdzLinkTarget;
    /**
     * Lists archive paths.
     *
     * @param options - Listing controls.
     */
    listPaths(options?: MdzArchiveListOptions): string[];
    /**
     * Lists archive entries with basic type metadata.
     *
     * @param options - Listing controls.
     */
    listEntries(options?: MdzArchiveListOptions): MdzArchiveEntryInfo[];
    /**
     * Returns true if an entry path exists (file or directory).
     *
     * @param path - Archive-relative path.
     */
    hasEntry(path: string): boolean;
    /**
     * Reads UTF-8 text content from an entry.
     *
     * @param path - Archive-relative file path.
     */
    readText(path: string): Promise<string>;
    /**
     * Reads raw bytes from an entry.
     *
     * @param path - Archive-relative file path.
     */
    readBytes(path: string): Promise<Uint8Array>;
    /**
     * Reads entry content as raw base64 (no data URI prefix).
     *
     * @param path - Archive-relative file path.
     */
    readBase64(path: string): Promise<string>;
    /** Central directory records by normalized name, from the raw bytes; null when unavailable. */
    private rawEntryIndex;
    private getRawEntry;
    /**
     * An entry's bytes. Decompressed from the archive bytes when they're available, stopping at the
     * declared size and checking the CRC-32: data past the declared size is `ERR_LIMIT_EXCEEDED`;
     * short, mismatched or undecompressable data is `ERR_ZIP_INVALID` (§13.1). Never returns corrupt
     * data as success. Archives opened with a custom ZIP factory are read through it.
     */
    private readEntryData;
    /** An entry's UTF-8 text, checked as {@link readEntryData} describes. A leading BOM is kept. */
    private readEntryText;
    private static inflateEntryChecked;
    /**
     * Reads entry content and returns a data URI string.
     *
     * @param path - Archive-relative file path.
     * @param fallbackMime - Optional fallback MIME when extension is unknown.
     */
    readDataUri(path: string, fallbackMime?: string): Promise<string>;
    /**
     * Finds orphaned image assets from markdown references.
     *
     * @param options - Scan options.
     */
    findOrphanedAssets(options?: MdzOrphanedAssetsOptions): Promise<MdzOrphanedAssetsResult>;
    /**
     * Returns a normalized app/editor workspace model for this archive.
     *
     * @param options - Workspace open controls.
     */
    openWorkspace(options?: MdzOpenWorkspaceOptions): Promise<MdzWorkspace>;
    /**
     * Checks a manifest a producer is about to write (§6.4, §14.1). Critical fields must be valid
     * (see `checkManifest`), and so must every descriptive field present: a producer must not
     * write values a consumer would ignore. Unknown fields are never checked. Throws `ERR_*` errors.
     */
    static validateManifest(manifest: unknown): asserts manifest is MdzManifest;
    /** The pre-1.0 `mdz` version field: a newer major is still refused; anything else is left alone. */
    private static checkLegacyMdzField;
    /**
     * Parses and checks `manifest.json` if present (§6.4).
     *
     * Throws for an unreadable manifest or an invalid critical field (`spec`, `spec.version`,
     * `mode`, `entryPoint`). Descriptive fields with a wrong type or value are ignored — left out
     * of the returned object and reported by {@link validate} — as is a `cover` that names no file.
     * Unknown fields are returned unchanged. For duplicate members the last one wins.
     */
    readManifest(): Promise<MdzManifest | null>;
    /**
     * Resolves archive interpretation mode using manifest data or the spec default.
     */
    resolveMode(): Promise<MdzManifestMode>;
    /**
     * Validates archive conformance and returns errors/warnings.
     *
     * Errors: invalid entry names (§5.4), an unreadable manifest or invalid critical field (§6.4),
     * and an entry point that can't be resolved (§5.5). Warnings: symbolic link entries, which are
     * skipped (§4, §13.1); ignored descriptive manifest fields and duplicate members (§6.4); a
     * missing `cover`; and missing version metadata.
     */
    validate(options?: MdzValidateOptions): Promise<MdzValidationResult>;
    /**
     * Images a Markdown document uses (`![](…)` and `<img src>`) that aren't in the archive. A
     * warning, not an error: the spec doesn't make a broken image non-conforming, but it's the
     * most common producer mistake. Web and `data:` images, and paths that leave the archive, are
     * not checked here.
     */
    private missingImageWarnings;
    /**
     * Resolves the primary markdown entry point for rendering.
     *
     * @throws When no unambiguous entry point can be determined.
     */
    resolveEntryPoint(): Promise<string>;
    private static getArchivePaths;
    private static getArchiveEntries;
    private findEntryWithDirectoryFallback;
    private getFileEntryOrThrow;
    private static getPathExtension;
    private static isImagePath;
    private static getDocumentTitle;
    /**
     * Extracts every image reference target found in a block of Markdown text,
     * from both `![alt](target)` syntax and raw `<img src="target">` HTML tags,
     * ignoring fenced/indented code blocks and inline code spans
     * (used for sizing/alignment control Markdown syntax can't express).
     * Targets are returned raw/unresolved — relative to whatever base the
     * caller's markdown lives at — with surrounding `<...>` wrapping and
     * Markdown title text (`"..."`/`'...'` after the URL) stripped, but no
     * further normalization, decoding, or filtering by scheme/existence.
     *
     * This is the single canonical implementation other MDZip packages should
     * call instead of re-deriving their own copy of these two regexes: a
     * previous fix here (recognizing raw `<img src>` refs, mdzip-editor#24)
     * only reached this package and `@mdzip/editor`'s own internal copy at the
     * time, leaving other independent copies elsewhere still `![]()`-only.
     */
    static extractImageReferences(markdown: string): string[];
    private static readonly HTML_BLOCK_STARTS;
    /** Hide code, and Markdown image syntax in HTML blocks, before scanning images, preserving newlines and source positions. */
    private static maskMarkdownCode;
    private static cleanMarkdownLinkTarget;
    private static hasUriScheme;
    private static resolveAssetPathCase;
    private static removeEntrySamePath;
    /** Files whose line endings a producer normalizes to LF when it writes them (§12.2). */
    private static isTextFile;
    private static normaliseLf;
    private static readExistingManifestObject;
    private static parseManifestObjectContent;
    private static ensureManifestSpecObject;
    private static stampManifestObject;
    private static readMutationInputAsText;
    private static readMutationInputAsBinary;
    private static writeZipEntry;
    private static finalizeMutation;
}
/**
 * Packaging helpers for creating `.mdz` archives from source files.
 */
export declare class MdzPackagerCore {
    /**
     * Default include globs for markdown and common image assets.
     */
    static readonly DEFAULT_FILTERS: string[];
    /**
     * Normalizes input file paths for archive packaging.
     *
     * @param path - Source file path.
     */
    static normalizePath(path: string): string;
    /**
     * Validates archive path constraints.
     *
     * @param path - Archive-relative path.
     */
    static validateArchivePath(path: string): string | null;
    /**
     * Sanitizes one archive path segment by replacing forbidden characters.
     *
     * @param segment - Single path segment.
     */
    static sanitisePathSegment(segment: string): string;
    /**
     * Sanitizes a full archive path by normalizing each path segment.
     *
     * @param path - Candidate archive path.
     */
    static sanitiseArchivePath(path: string): string;
    /**
     * Ensures archive path uniqueness by appending `-2`, `-3`, etc when needed.
     *
     * @param candidate - Desired archive path.
     * @param usedPaths - Case-insensitive set of already-used paths.
     */
    static makeUniqueArchivePath(candidate: string, usedPaths: Set<string>): string;
    /**
     * Tests whether a path matches a glob pattern supporting `*`, `?`, and `**`.
     *
     * @param path - Archive-relative path.
     * @param pattern - Glob pattern.
     */
    static globMatch(path: string, pattern: string): boolean;
    /**
     * Returns true if a path matches at least one filter pattern.
     *
     * @param path - Archive-relative path.
     * @param filters - Glob filter list.
     */
    static matchesAnyFilter(path: string, filters: string[]): boolean;
    /**
     * Builds a generated manifest from packaging options, or `null` when none is needed.
     *
     * @param rootName - Root/source label for fallback title.
     * @param options - Packaging options.
     */
    /** The `producer.application` to write: the given fields that are non-empty strings, or null if none are. */
    static producerApplication(application?: MdzManifestProducerNode | null): MdzManifestProducerNode | null;
    static buildManifestFromOptions(rootName: string, options: MdzPackOptions): MdzManifest | null;
    /** Library-managed manifest fields that are left out rather than written as `null` (§6.4). */
    private static readonly OPTIONAL_MANIFEST_FIELDS;
    /**
     * Removes library-managed fields that are `null` or `undefined`: §6.4 treats `null` as a wrong
     * type, so a missing value is written as an absent member. Unknown fields are left alone.
     */
    private static pruneManifest;
    /**
     * Resolves the entry point per spec 1.2.0 §5.5 (see `MdzArchiveCore.resolveEntryPointStrict`),
     * returning null instead of throwing when there is none — including when the manifest's
     * `entryPoint` is invalid or missing, which never falls back to another file.
     *
     * @param archivePaths - Archive file paths.
     * @param manifest - Optional manifest with `entryPoint`.
     */
    static resolveEntryPoint(archivePaths: string[], manifest?: {
        entryPoint?: unknown;
    } | null): string | null;
    /**
     * Generates a simple index markdown page for archives without a clear entry point.
     *
     * @param markdownPaths - Markdown files to list.
     * @param title - Optional heading title.
     */
    static buildGeneratedIndex(markdownPaths: string[], title?: string | null): string;
    /**
     * Creates a canonical MDZip manifest from app-safe metadata.
     *
     * @param metadata - Editable manifest fields.
     */
    static createManifest(metadata?: MdzManifestEditableMetadata & Pick<MdzManifest, 'mode' | 'entryPoint'>): MdzManifest;
    /**
     * Updates a manifest while preserving spec-managed fields unless explicitly changed elsewhere.
     *
     * @param manifest - Existing manifest, or `null` to create one.
     * @param updates - Editable metadata updates.
     * @param options - Timestamp controls.
     */
    static updateManifest(manifest: MdzManifest | null, updates?: MdzManifestEditableMetadata & Partial<Pick<MdzManifest, 'mode' | 'entryPoint'>>, options?: MdzManifestUpdateOptions): MdzManifest;
    /**
     * Splits a manifest into spec-managed fields and ordinary editable metadata.
     *
     * @param manifest - Manifest to split.
     */
    static splitManifestMetadata(manifest: MdzManifest): {
        reserved: MdzManifestReservedFields;
        editable: MdzManifestEditableMetadata;
    };
    /**
     * Creates a workspace asset from a browser `File`/`Blob` or raw bytes.
     *
     * @param source - Asset source.
     * @param targetPath - Optional archive path override.
     */
    static createWorkspaceAssetFromFile(source: File | Blob | ArrayBuffer | Uint8Array, targetPath?: string): Promise<MdzWorkspaceAsset>;
    /**
     * Exports a workspace asset as a browser-safe `Blob`.
     *
     * @param asset - Workspace asset.
     */
    static exportWorkspaceAsset(asset: MdzWorkspaceAsset): Promise<Blob>;
    /**
     * Builds an `.mdz` archive from a normalized workspace.
     *
     * Documents opened lazily (`includeLazyDocumentReaders`) are resolved via
     * their `readText()` reader before packing, so unopened documents keep their
     * content. Throws `ERR_LAZY_TEXT_UNAVAILABLE` when a lazy document has empty
     * `text` and no `readText` reader (e.g. the closure was dropped by a
     * serialization boundary), instead of silently writing an empty file.
     *
     * @param workspace - Workspace model.
     * @param options - Build controls and metadata overrides.
     * @param zipWriterFactory - Optional custom zip writer.
     */
    static buildWorkspace(workspace: MdzWorkspace, options?: MdzBuildWorkspaceOptions, zipWriterFactory?: ZipWriterFactoryLike): Promise<MdzPackBuildResult>;
    private static normalizeLf;
    /** Files whose line endings a producer normalizes to LF when it writes them (§12.2). */
    private static isTextFile;
    private static isImagePath;
    private static readProvidedManifest;
    private static ensureCanonicalManifest;
    private static readBinarySource;
    private static readWorkspaceAssetBytes;
    /**
     * Builds an `.mdz` archive from input files and packaging options.
     *
     * @param files - Source file candidates.
     * @param rootName - Root/source label for generated metadata.
     * @param options - Packaging options.
     * @param zipWriterFactory - Optional custom zip writer.
     */
    static buildArchive(files: MdzPackInputFile[], rootName: string, options: MdzPackOptions, zipWriterFactory?: ZipWriterFactoryLike): Promise<MdzPackBuildResult>;
    private static getDefaultZipWriterFactory;
}
export {};
//# sourceMappingURL=mdz-core.d.ts.map