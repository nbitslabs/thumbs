package com.nbitslabs.thumbs.safety

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class RiskyActionsTest {
    @Test fun `recognises risky controls`() {
        assertEquals("send", RiskyActions.match("Send"))
        assertEquals("pay now", RiskyActions.match("Pay now"))
        assertEquals("delete", RiskyActions.match("Delete conversation"))
        assertEquals("place order", RiskyActions.match("Place order · ₹499"))
        assertEquals("发送", RiskyActions.match("发送"))
        assertEquals("send", RiskyActions.match(listOf(null, "Message", "Send")))
    }

    @Test fun `ignores harmless labels and long content`() {
        assertNull(RiskyActions.match("Settings"))
        assertNull(RiskyActions.match("Sender details"))
        assertNull(RiskyActions.match("Posts"))
        assertNull(RiskyActions.match("Recall"))
        assertNull(RiskyActions.match("Can you send me the report from yesterday's meeting please?"))
        assertNull(RiskyActions.match(""))
        assertNull(RiskyActions.match(null as String?))
    }

    @Test fun `allows post notification toggles while keeping post and other risky controls blocked`() {
        for (safe in listOf(
            "Post notifications",
            "Post notification",
            "Turn on post notifications",
            "Turn off post notifications",
            "Manage post notifications",
            "TURN ON POST NOTIFICATIONS",
            "Turn on post notifications for @dev",
        )) {
            assertNull("Expected '$safe' to be allowed", RiskyActions.match(safe))
        }

        // Publishing controls remain strictly blocked
        assertEquals("post", RiskyActions.match("Post"))
        assertEquals("post", RiskyActions.match("New post"))
        assertEquals("post", RiskyActions.match("Post comment"))
        assertEquals("post", RiskyActions.match("Post now"))
        assertEquals("reply", RiskyActions.match("Post reply"))
        assertEquals("post", RiskyActions.match("Post about post notifications"))

        // Other risky verbs combined with "post notifications" remain blocked
        assertEquals("delete", RiskyActions.match("Delete post notifications"))
        assertEquals("remove", RiskyActions.match("Remove post notifications"))
        assertEquals("allow", RiskyActions.match("Allow post notifications"))
    }
}
