package com.jarvis.phone

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class EventLogPolicyTest {

    @Test
    fun redactsOtpKeysAndCardDigits() {
        val raw = "OTP: 482913 with key gsk_1234567890123456789012345 card 4111 2222 3333 4444"
        val clean = EventLogPolicy.redact(raw)
        assertFalse(clean.contains("482913"))
        assertFalse(clean.contains("gsk_1234567890123456789012345"))
        assertFalse(clean.contains("4111 2222 3333 4444"))
        assertTrue(clean.contains("[REDACTED_CODE]"))
        assertTrue(clean.contains("[REDACTED_KEY]"))
        assertTrue(clean.contains("[REDACTED_CARD]"))
    }

    @Test
    fun prunesExpiredEventsAndSummarizesMissedItems() {
        val now = 100L * 24 * 60 * 60 * 1_000L
        val events = listOf(
            EventLogPolicy.EventEntry("old", now - EventLogPolicy.RETENTION_MS - 1_000L, EventLogPolicy.Category.SYSTEM, "Old", "x"),
            EventLogPolicy.EventEntry("t1", now - 60_000L, EventLogPolicy.Category.TASK, "Backup", "failed", outcome = "failed"),
            EventLogPolicy.EventEntry("a1", now - 30_000L, EventLogPolicy.Category.APPROVAL, "Send SMS", "Mom", outcome = "pending"),
        )
        val pruned = EventLogPolicy.prune(events, now)
        assertEquals(listOf("a1", "t1"), pruned.map { it.id })

        val summary = EventLogPolicy.summarizeSince(pruned, now - 120_000L)
        assertTrue(summary.contains("2 event(s)"))
        assertTrue(summary.contains("1 awaiting approval"))
        assertTrue(summary.contains("1 failed"))
    }
}
