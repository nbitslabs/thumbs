package com.nbitslabs.thumbs.share

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ShareCaptureTest {

    @Test fun `extractUrls captures clean http and https URLs and strips trailing punctuation`() {
        val text = """
            Check (https://example.com/articles/123), plus https://x.com/user/status/1899999999999999999?s=20!
            Also http://news.example.org/item?id=7; and [https://en.wikipedia.org/wiki/Android_(operating_system)].
            Escaped tree text: \"https://example.org/quoted/path\" and duplicate https://example.com/articles/123.
        """.trimIndent()

        assertEquals(
            listOf(
                "https://example.com/articles/123",
                "https://x.com/user/status/1899999999999999999?s=20",
                "http://news.example.org/item?id=7",
                "https://en.wikipedia.org/wiki/Android_(operating_system)",
                "https://example.org/quoted/path",
            ),
            ShareCapture.extractUrls(text),
        )
    }

    @Test fun `extractUrls ignores blank input and bare or punctuation-only schemes`() {
        assertEquals(emptyList<String>(), ShareCapture.extractUrls(""))
        assertEquals(emptyList<String>(), ShareCapture.extractUrls("   "))
        assertEquals(
            listOf("https://ok.dev/1"),
            ShareCapture.extractUrls("Broken (https://) http://. https:/// and https://ok.dev/1."),
        )
    }

    @Test fun `extractUrls skips ellipsized preview URLs by default`() {
        val text = "Truncated https://x.com/user/status/1899999\u2026 and middle https://example.com/\u2026/post and full https://example.com/ok."
        assertEquals(listOf("https://example.com/ok"), ShareCapture.extractUrls(text))
    }

    @Test fun `findNewSharedItem returns newest unseen item or null`() {
        val old1 = SharedItem(id = "id-1", receivedAt = 100L, text = "https://example.com/1", urls = listOf("https://example.com/1"))
        val old2 = SharedItem(id = "id-2", receivedAt = 200L, text = "https://example.com/2", urls = listOf("https://example.com/2"))
        val fresh = SharedItem(id = "id-3", receivedAt = 300L, text = "https://example.com/3", urls = listOf("https://example.com/3"))
        val fresher = SharedItem(id = "id-4", receivedAt = 400L, text = "https://example.com/4", urls = listOf("https://example.com/4"))

        val beforeIds = setOf("id-1", "id-2")

        assertNull(ShareCapture.findNewSharedItem(beforeIds, emptyList()))
        assertNull(ShareCapture.findNewSharedItem(beforeIds, listOf(old2, old1)))
        assertEquals(fresh, ShareCapture.findNewSharedItem(beforeIds, listOf(fresh, old2, old1)))
        // Newest-first list picks the most recent unseen item
        assertEquals(fresher, ShareCapture.findNewSharedItem(beforeIds, listOf(fresher, fresh, old2)))
        // Works when ring buffer evicts an older beforeId
        assertEquals(fresh, ShareCapture.findNewSharedItem(beforeIds, listOf(fresh, old2)))
    }

    @Test fun `isSystemShareSheetPackage recognizes verified AOSP chooser packages and rejects SystemUI and apps`() {
        assertEquals(setOf("android", "com.android.intentresolver"), ShareCapture.SYSTEM_SHARE_SHEET_PACKAGES)

        for (chooser in listOf(
            "android",
            "ANDROID",
            "com.android.intentresolver",
            "  com.android.intentresolver  ",
        )) {
            assertTrue("Expected '$chooser' to be recognized as a system share sheet", ShareCapture.isSystemShareSheetPackage(chooser))
        }

        for (nonChooser in listOf(
            null,
            "",
            "   ",
            "com.android.systemui",
            "com.twitter.android",
            "com.android.chrome",
            "com.google.android.apps.nexuslauncher",
            "com.nbitslabs.thumbs",
            "com.android.intentresolver.fake",
        )) {
            assertFalse("Expected '$nonChooser' not to be recognized as a system share sheet", ShareCapture.isSystemShareSheetPackage(nonChooser))
        }
    }

    @Test fun `direct share target matchers gate bare Thumbs on allowBareAppName and reject unrelated labels`() {
        assertEquals(listOf("Save to Thumbs", "Thumbs"), ShareCapture.DIRECT_SHARE_LABELS)

        // Exact/composite "Save to Thumbs" matches both inside and outside system choosers
        for (allowBare in listOf(false, true)) {
            assertEquals(0, ShareCapture.matchDirectShareRank("Save to Thumbs", allowBareAppName = allowBare))
            assertEquals(0, ShareCapture.matchDirectShareRank("  save   to   thumbs  ", allowBareAppName = allowBare))
            assertEquals(0, ShareCapture.matchDirectShareRank("Save to Thumbs, Thumbs", allowBareAppName = allowBare))
            assertEquals(0, ShareCapture.matchDirectShareRank("Thumbs, Save to Thumbs", allowBareAppName = allowBare))
            assertEquals(0, ShareCapture.matchDirectShareRank("Save to Thumbs Thumbs", allowBareAppName = allowBare))
            assertEquals(0, ShareCapture.matchDirectShareRank("Thumbs Save to Thumbs", allowBareAppName = allowBare))
            assertTrue(ShareCapture.isDirectShareLabel("Save to Thumbs", allowBareAppName = allowBare))
        }

        // Bare "Thumbs" is rejected by default (e.g. launcher icon) and allowed only in system choosers
        assertNull(ShareCapture.matchDirectShareRank("Thumbs"))
        assertNull(ShareCapture.matchDirectShareRank("Thumbs", allowBareAppName = false))
        assertFalse(ShareCapture.isDirectShareLabel("Thumbs"))
        assertEquals(1, ShareCapture.matchDirectShareRank("Thumbs", allowBareAppName = true))
        assertEquals(1, ShareCapture.matchDirectShareRank(" THUMBS ", allowBareAppName = true))
        assertTrue(ShareCapture.isDirectShareLabel("Thumbs", allowBareAppName = true))

        for (unrelated in listOf(
            null,
            "",
            "   ",
            "Two thumbs up",
            "Thumbs up",
            "Thumbs remote control",
            "Tap Save to Thumbs here",
            "Delete Save to Thumbs",
            "Save to Thumbs is broken",
            "Save to Thumbs, delete",
            "How to Save to Thumbs",
            "A long sentence describing Save to Thumbs for sharing links across Android devices",
        )) {
            assertNull("Expected '$unrelated' not to match direct share target", ShareCapture.matchDirectShareRank(unrelated, allowBareAppName = true))
            assertFalse("Expected '$unrelated' to be false", ShareCapture.isDirectShareLabel(unrelated, allowBareAppName = true))
        }
    }

    @Test fun `intermediate share target matchers gate generic More on allowGenericMore and reject partial matches`() {
        assertEquals(listOf("Share via\u2026", "Share via...", "Share via", "More"), ShareCapture.INTERMEDIATE_SHARE_LABELS)

        for (allowMore in listOf(false, true)) {
            for (specific in listOf("Share via\u2026", "Share via...", "Share via ...", "Share via", "  SHARE VIA... ")) {
                assertEquals("Expected '$specific' to have rank 0", 0, ShareCapture.matchIntermediateShareRank(specific, allowGenericMore = allowMore))
                assertTrue(ShareCapture.isIntermediateShareLabel(specific, allowGenericMore = allowMore))
            }
        }

        // Generic "More" is rejected by default (e.g. feed overflow buttons) and allowed only when gated
        assertNull(ShareCapture.matchIntermediateShareRank("More"))
        assertNull(ShareCapture.matchIntermediateShareRank("More", allowGenericMore = false))
        assertFalse(ShareCapture.isIntermediateShareLabel("More"))
        assertEquals(1, ShareCapture.matchIntermediateShareRank("More", allowGenericMore = true))
        assertEquals(1, ShareCapture.matchIntermediateShareRank("  more  ", allowGenericMore = true))
        assertTrue(ShareCapture.isIntermediateShareLabel("More", allowGenericMore = true))

        for (unrelated in listOf(
            null,
            "",
            "Share",
            "Share link",
            "Share via Email",
            "More options",
            "Show more",
            "Read more",
            "Learn more",
        )) {
            assertNull("Expected '$unrelated' not to match intermediate share trigger", ShareCapture.matchIntermediateShareRank(unrelated, allowGenericMore = true))
            assertFalse(ShareCapture.isIntermediateShareLabel(unrelated, allowGenericMore = true))
        }
    }

    @Test fun `extractSharePreviewUrls isolates top chooser window and ignores background app URLs`() {
        val chooserSnapshot = """
            ## window keyboard app=com.google.android.inputmethod.latin
              [e1] Button "space" @0,1400,700,1560
            ## window app app=com.android.intentresolver title="Share" active focused
              [e2] TextView "https://x.com/dev/status/1234567890" @40,900,660,960
              [e3] TextView "Save to Thumbs" {clickable} @40,1100,200,1220
            ## window app app=com.twitter.android
              [e4] TextView "Check out https://background.example.com/unrelated" @40,300,660,500
        """.trimIndent()

        // Even if the chooser URL also appeared earlier (e.g. browser address bar), chooser window URLs are kept
        assertEquals(
            listOf("https://x.com/dev/status/1234567890"),
            ShareCapture.extractSharePreviewUrls(
                snapshotText = chooserSnapshot,
                beforeUrls = setOf("https://x.com/dev/status/1234567890", "https://background.example.com/unrelated"),
                inChooserWindow = true,
            ),
        )

        // When still inside the origin app window, URLs that existed before tapping Share are excluded
        val inAppSnapshot = """
            ## window app app=com.example.social active focused
              [e1] TextView "Old post link https://background.example.com/old" @20,100,680,200
              [e2] TextView "Share preview https://example.social/post/42" @20,1200,680,1280
        """.trimIndent()

        assertEquals(
            listOf("https://example.social/post/42"),
            ShareCapture.extractSharePreviewUrls(
                snapshotText = inAppSnapshot,
                beforeUrls = setOf("https://background.example.com/old"),
                inChooserWindow = false,
            ),
        )

        // Plain snapshot without window headers still extracts cleanly
        assertEquals(
            listOf("https://example.com/direct"),
            ShareCapture.extractSharePreviewUrls("Shared link: https://example.com/direct.", inChooserWindow = true),
        )

        // If the chooser already closed before snapshot ran, inChooserWindow=true must not leak origin app URLs
        val staleAppSnapshot = """
            ## window app app=com.twitter.android active focused
              [e1] TextView "https://background.example.com/feed-item" @20,100,680,200
        """.trimIndent()
        assertEquals(
            emptyList<String>(),
            ShareCapture.extractSharePreviewUrls(staleAppSnapshot, inChooserWindow = true),
        )

        // If another app window (e.g. PiP) sits above the system chooser, still isolate the chooser window
        val pipOverChooserSnapshot = """
            ## window app app=com.google.android.youtube
              [e1] TextView "https://youtube.com/pip-overlay" @400,100,680,300
            ## window app app=com.android.intentresolver title="Share" active focused
              [e2] TextView "https://x.com/dev/status/999" @40,900,660,960
        """.trimIndent()
        assertEquals(
            listOf("https://x.com/dev/status/999"),
            ShareCapture.extractSharePreviewUrls(pipOverChooserSnapshot, inChooserWindow = true),
        )
    }
}
