package com.nbitslabs.thumbs.share

import java.util.Locale

/**
 * Pure-Kotlin helpers for one-step Android Share-sheet URL capture.
 * Keeps zero Android runtime dependencies so JVM unit tests run directly.
 */
object ShareCapture {
    /** Labels identifying the Thumbs share target directly on a share sheet or chooser. */
    val DIRECT_SHARE_LABELS: List<String> = listOf(
        "Save to Thumbs",
        "Thumbs",
    )

    /** Labels identifying an intermediate trigger in an app's share sheet that opens Android's chooser. */
    val INTERMEDIATE_SHARE_LABELS: List<String> = listOf(
        "Share via\u2026",
        "Share via...",
        "Share via",
        "More",
    )

    /** Verified AOSP/Android system chooser and resolver packages that host the OS share sheet. */
    val SYSTEM_SHARE_SHEET_PACKAGES: Set<String> = setOf(
        "android",
        "com.android.intentresolver",
    )

    private const val MAX_TARGET_LABEL_LENGTH = 48
    private val DIRECT_COMPOSITE_LABELS: Set<String> = setOf(
        "save to thumbs, thumbs",
        "thumbs, save to thumbs",
        "save to thumbs thumbs",
        "thumbs save to thumbs",
    )
    private val WHITESPACE_REGEX = Regex("\\s+")
    private val WINDOW_APP_REGEX = Regex("\\bapp=([^\\s]+)")
    private val URL_REGEX = Regex("https?://[^\\s<>\"\u201c\u201d]+", RegexOption.IGNORE_CASE)

    /** True when [packageName] is a verified Android system share chooser / resolver package. */
    fun isSystemShareSheetPackage(packageName: String?): Boolean {
        val norm = packageName?.trim()?.lowercase(Locale.ROOT)?.takeIf { it.isNotEmpty() } ?: return false
        return norm in SYSTEM_SHARE_SHEET_PACKAGES
    }

    /**
     * Extracts unique http(s) URLs from [text], stripping trailing sentence/wrapper punctuation.
     * When [ignoreTruncated] is true (default), skips URLs containing Unicode ellipsis (`…`),
     * which Android TextViews and UiTree truncation insert into cut-off preview URLs.
     */
    fun extractUrls(text: String, ignoreTruncated: Boolean = true): List<String> {
        if (text.isBlank()) return emptyList()
        return URL_REGEX.findAll(text)
            .map { it.value }
            .filter { raw -> !ignoreTruncated || '\u2026' !in raw }
            .map { trimTrailingPunctuation(it) }
            .filter { url ->
                val rest = url.substringAfter("://", "")
                rest.isNotEmpty() && rest.any { it.isLetterOrDigit() }
            }
            .distinct()
            .toList()
    }

    /**
     * Returns the newest [SharedItem] in [afterItems] whose id was not in [beforeIds],
     * or `null` if no new shared item has arrived.
     */
    fun findNewSharedItem(beforeIds: Set<String>, afterItems: List<SharedItem>): SharedItem? =
        afterItems.firstOrNull { it.id !in beforeIds }

    /**
     * Priority rank for a direct Thumbs share-sheet target label (lower is preferred),
     * or `null` when [label] does not match.
     *
     * Always matches `"Save to Thumbs"` (including composite Android chooser labels such as
     * `"Save to Thumbs, Thumbs"`) at rank 0. Bare `"Thumbs"` (rank 1) is matched only when
     * [allowBareAppName] is true (i.e. inside a verified system share sheet, never on a launcher
     * where tapping `"Thumbs"` would open the app itself).
     */
    fun matchDirectShareRank(label: String?, allowBareAppName: Boolean = false): Int? {
        val norm = normalizeLabel(label)
        if (norm.isEmpty() || norm.length > MAX_TARGET_LABEL_LENGTH) return null
        return when {
            norm == "save to thumbs" || norm in DIRECT_COMPOSITE_LABELS -> 0
            allowBareAppName && norm == "thumbs" -> 1
            else -> null
        }
    }

    fun isDirectShareLabel(label: String?, allowBareAppName: Boolean = false): Boolean =
        matchDirectShareRank(label, allowBareAppName) != null

    /**
     * Priority rank for an intermediate share-sheet trigger (lower is preferred),
     * or `null` when [label] does not match.
     *
     * Always matches explicit `"Share via…"` / `"Share via..."` / `"Share via"` at rank 0.
     * Generic `"More"` (rank 1) is matched only when [allowGenericMore] is true (e.g. inside a
     * newly opened share-sheet window), rejecting partial substring matches like `"More options"`
     * or `"Show more"`.
     */
    fun matchIntermediateShareRank(label: String?, allowGenericMore: Boolean = false): Int? {
        val norm = normalizeLabel(label)
        if (norm.isEmpty()) return null
        val withoutEllipsis = norm.trimEnd('.', '\u2026').trimEnd()
        return when {
            withoutEllipsis == "share via" -> 0
            allowGenericMore && norm == "more" -> 1
            else -> null
        }
    }

    fun isIntermediateShareLabel(label: String?, allowGenericMore: Boolean = false): Boolean =
        matchIntermediateShareRank(label, allowGenericMore) != null

    /**
     * Returns only the top-most visible app window section from a `UiTree.snapshot` dump,
     * skipping keyboard/system/hidden-Thumbs headers when present. If no window headers are
     * present, returns [snapshotText] unchanged.
     */
    fun topWindowSection(snapshotText: String): String {
        val lines = snapshotText.lineSequence().toList()
        val headers = lines.indices.filter { lines[it].startsWith("## window ") }
        if (headers.isEmpty()) return snapshotText
        val chosenIdx = headers.firstOrNull { i ->
            val h = lines[i]
            h.startsWith("## window app") && !h.contains("(hidden:")
        } ?: headers.first()
        val nextHeader = headers.firstOrNull { it > chosenIdx } ?: lines.size
        return lines.subList(chosenIdx, nextHeader).joinToString("\n")
    }

    /**
     * Returns only the verified system chooser window section from a `UiTree.snapshot` dump,
     * or `null` when window headers are present and none belong to a system share sheet package.
     * If no window headers are present, returns [snapshotText] unchanged.
     */
    fun chooserWindowSection(snapshotText: String): String? {
        val lines = snapshotText.lineSequence().toList()
        val headers = lines.indices.filter { lines[it].startsWith("## window ") }
        if (headers.isEmpty()) return snapshotText
        val chosenIdx = headers.firstOrNull { i ->
            val h = lines[i]
            if (!h.startsWith("## window app") || h.contains("(hidden:")) return@firstOrNull false
            val pkg = WINDOW_APP_REGEX.find(h)?.groupValues?.get(1)
            isSystemShareSheetPackage(pkg)
        } ?: return null
        val nextHeader = headers.firstOrNull { it > chosenIdx } ?: lines.size
        return lines.subList(chosenIdx, nextHeader).joinToString("\n")
    }

    /**
     * Extracts candidate shared URL(s) from a `UiTree.snapshot` dump.
     * When [inChooserWindow] is true, verifies a system share sheet window is present in the
     * snapshot and returns all URLs from that window; otherwise excludes [beforeUrls] that were
     * already visible prior to opening the share sheet.
     */
    fun extractSharePreviewUrls(
        snapshotText: String,
        beforeUrls: Set<String> = emptySet(),
        inChooserWindow: Boolean = true,
    ): List<String> {
        if (inChooserWindow) {
            val section = chooserWindowSection(snapshotText) ?: return emptyList()
            return extractUrls(section)
        }
        return extractUrls(topWindowSection(snapshotText)).filterNot { it in beforeUrls }
    }

    private fun normalizeLabel(label: String?): String =
        label?.trim()?.replace(WHITESPACE_REGEX, " ")?.lowercase(Locale.ROOT) ?: ""

    private fun trimTrailingPunctuation(raw: String): String {
        var s = raw
        while (s.isNotEmpty()) {
            val last = s.last()
            val strip = when (last) {
                '.', ',', ';', ':', '!', '?', '\'', '"', '\u2019', '\u201d', '>', ']', '}', '\\', '`' -> true
                ')' -> s.count { it == ')' } > s.count { it == '(' }
                else -> false
            }
            if (!strip) break
            s = s.dropLast(1)
        }
        return s
    }
}
