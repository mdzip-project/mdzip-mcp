/**
 * MDZip spec 1.2.0 rules that don't need a ZIP: path validation and matching
 * (§5.4, §5.4.1), manifest validation (§6.4) and link resolution (§9.3–9.6).
 *
 * Errors follow the library convention: `Error` whose message starts with the
 * spec error code, e.g. `ERR_PATH_TRAVERSAL: ...`.
 */
/** The MDZip specification version this library implements and writes. */
export declare const MDZ_SPEC_VERSION = "1.2.0";
/** The highest `spec.version` major this library reads (§11.2). */
export declare const MDZ_SUPPORTED_MAJOR = 1;
/** Modes defined by the spec (§5.7). */
export declare const MDZ_MODES: readonly string[];
/** Support file names (§5.5), compared ASCII case-insensitively, with .md or .markdown. */
export declare const MDZ_SUPPORT_FILE_NAMES: readonly string[];
/** A coded validation problem: `code` is a spec error code such as `ERR_PATH_TRAVERSAL`. */
export interface MdzCodedProblem {
    code: string;
    message: string;
}
/**
 * An error with a spec error code (§16.5), such as `ERR_ENTRYPOINT_MISSING`, in `code`. The
 * message still starts with the code (`"ERR_ENTRYPOINT_MISSING: …"`), as it always has, so code
 * that reads the message keeps working.
 */
export declare class MdzError extends Error {
    readonly code: string;
    constructor(code: string, message: string, options?: {
        cause?: unknown;
    });
    /** An `MdzError` from a `"CODE: message"` string. */
    static fromMessage(text: string, options?: {
        cause?: unknown;
    }): MdzError;
}
/** An `MdzError` with message `"CODE: message"`. */
export declare function mdzError(code: string, message: string, options?: {
    cause?: unknown;
}): MdzError;
/** The spec error code of an error: its `code`, else the code at the start of its message, or null. */
export declare function mdzErrorCode(error: unknown): string | null;
/** Unicode Normalization Form C. */
export declare function nfc(path: string): string;
/** Lowercases A–Z only, never locale-aware (§5.4.1): `LICENSE` → `license`, even under Turkish rules. */
export declare function asciiLower(text: string): string;
/** Path equality per §5.4.1: case-sensitive, after NFC normalization. */
export declare function samePath(a: string, b: string): boolean;
/** The stored path in `paths` that matches `wanted` (§5.4.1), or null. */
export declare function findPath(paths: Iterable<string>, wanted: string): string | null;
/** True for `.md` / `.markdown`, extension compared ASCII case-insensitively. */
export declare function isMarkdownPath(path: string): boolean;
/** True for a root-level support file (§5.5): README, AGENTS, LICENSE, CHANGELOG or CONTRIBUTING. */
export declare function isSupportFile(path: string): boolean;
/** Why `path` isn't a valid archive entry path (§5.4), or null. A trailing `/` marks a directory entry. */
export declare function pathProblem(path: string): MdzCodedProblem | null;
/**
 * Why a set of entry names can't form one archive (§5.4), or null. Names ending in `/` are
 * directory entries. Two names equal after NFC are duplicates (`ERR_DUPLICATE_PATH`); a file
 * whose path is also a directory of another entry is a conflict (`ERR_PATH_CONFLICT`).
 */
export declare function entrySetProblem(names: Iterable<string>): MdzCodedProblem | null;
/**
 * Why a manifest `entryPoint` value isn't a valid entry point path (§5.5), or null.
 * Valid: a non-empty string, a relative archive path (§5.4) naming a file, with a
 * .md/.markdown extension. A single leading `./` is allowed.
 */
export declare function entryPointProblem(value: unknown): string | null;
/** Why a manifest `cover` value isn't a valid path (§6.2), or null: like `entryPoint`, any file type. */
export declare function coverProblem(value: unknown): string | null;
/** True for a Semantic Versioning 2.0.0 string. */
export declare function isSemver(value: unknown): value is string;
/** True for an RFC 3339 date-time string (§6.1). */
export declare function isDateTime(value: unknown): value is string;
/** Names of members that appear more than once in the same object of a JSON text (§6.4). */
export declare function findDuplicateMembers(text: string): string[];
/**
 * Parses `manifest.json` text (a UTF-8 BOM is ignored). Throws `ERR_MANIFEST_INVALID` unless it
 * is JSON whose top-level value is an object. For duplicate members the last one wins (as
 * `JSON.parse` does); their names are returned so callers can report them (§6.4).
 */
export declare function parseManifestText(text: string): {
    manifest: Record<string, unknown>;
    duplicateMembers: string[];
};
/**
 * Applies the §6.4 rules to a parsed manifest and returns the descriptive fields a consumer
 * ignores because their type or value is wrong. Critical fields throw:
 * `spec`/`spec.version` (`ERR_MANIFEST_INVALID`, or `ERR_VERSION_UNSUPPORTED` for a newer
 * major), `mode` (`ERR_MANIFEST_INVALID` or `ERR_MODE_UNSUPPORTED`) and, unless
 * `options.entryPoint` is false, `entryPoint` (`ERR_ENTRYPOINT_INVALID`). `null` is a wrong
 * type. Unrecognized fields are never checked.
 */
export declare function checkManifest(manifest: Record<string, unknown>, options?: {
    entryPoint?: boolean;
}): string[];
/** A link written in document `path` of the archive at host path `archive`. */
export interface MdzArchiveLinkSource {
    archive: string;
    path: string;
}
/** A link written in an ordinary file at host path `host`. */
export interface MdzHostLinkSource {
    host: string;
}
export type MdzLinkSource = MdzArchiveLinkSource | MdzHostLinkSource;
export type MdzLinkUse = 'navigate' | 'embed';
export type MdzUnresolvedReason = 'not-found' | 'invalid' | 'unsupported' | 'no-host-location' | 'nested-archive' | 'denied';
/**
 * Where a link points. `kind` is `internal` (`entry` in the source archive), `host` (host file
 * `path`), `archive` (`entry` in archive `archive`, addressed through the host), `url` (not a
 * path) or `unresolved` (with a `reason`). Fields that don't apply are absent.
 */
export interface MdzLinkTarget {
    kind: 'internal' | 'host' | 'archive' | 'url' | 'unresolved';
    archive?: string;
    entry?: string;
    path?: string;
    fragment?: string;
    reason?: MdzUnresolvedReason;
}
/**
 * What link resolution needs to know about the files around an archive. Host paths are
 * `/`-separated. Capability flags default to true and trust settings to "trust everything,
 * no outside resources" (§9.4–9.6).
 */
export interface MdzLinkHost {
    /** What exists at a host path: a file, a directory, an MDZip archive, or nothing. */
    kind(path: string): 'file' | 'directory' | 'archive' | null;
    /** The stored entry path in `archive` matching `entry` (NFC, case-sensitive), or null. */
    findEntry(archive: string, entry: string): string | null;
    /** The entry point of `archive` (§5.5), or null. */
    entryPoint(archive: string): string | null;
    /** False when the archive was opened from bytes and has no location (§9.4). */
    hostLocation?: boolean;
    /** Whether links may leave the archive for files next to it (§9.4). */
    outsideLinks?: boolean;
    /** Whether links may enter archives (§9.5). */
    intoArchiveLinks?: boolean;
    /** Trust boundary (§9.6): `''` (default) trusts the whole host; null trusts nothing. */
    trustRoot?: string | null;
    /** Host paths outside the boundary that the user explicitly allowed. */
    allowedPaths?: readonly string[];
    /** Whether embeds may load resources from outside an archive (inside the boundary only). */
    loadOutsideResources?: boolean;
}
/** True for a name with an `.mdz` extension, compared ASCII case-insensitively. */
export declare function isMdzName(name: string): boolean;
/**
 * Resolves a Markdown link destination written in `source` (§9.3–9.6).
 *
 * `use` is `navigate` for a link the user follows, or `embed` for a resource the document loads
 * automatically (an image, a stylesheet). Host targets outside the trust boundary are `denied`
 * whether or not they exist; embeds that leave an archive are `denied` unless the host sets
 * `loadOutsideResources`. A `..` is never clamped at the archive root.
 */
export declare function resolveLink(source: MdzLinkSource, link: string, host: MdzLinkHost, use?: MdzLinkUse): MdzLinkTarget;
//# sourceMappingURL=spec.d.ts.map