package com.jarvis.phone

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class StageCTest {

    @Test
    fun directMatchSupportsAliasesFuzzySuggestionsAndEmergencyGuard() {
        val rows = listOf(
            DirectMatch.PhoneRow(1, "Mom", "111", superPrimary = true, mobile = true),
            DirectMatch.PhoneRow(2, "Rahul", "222", superPrimary = false, mobile = true),
        )
        assertEquals(DirectMatch.Pick.One("Mom", "111"), DirectMatch.pickContact("mother", rows))
        assertEquals(listOf("Rahul"), DirectMatch.closest("Rahl", rows))
        assertTrue(DirectMatch.isWellKnownEmergencyNumber("112"))
        assertTrue(DirectMatch.isWellKnownEmergencyNumber("911"))
        assertFalse(DirectMatch.isWellKnownEmergencyNumber("+91 98200 12345"))
    }

    @Test
    fun screenPrivacyFilterRedactsPasswordsAndFlagsSensitiveApps() {
        val nodes = listOf(
            ScreenPrivacyFilter.NodeSummary("Sign in"),
            ScreenPrivacyFilter.NodeSummary("hunter2", isPassword = true),
        )
        assertTrue(ScreenPrivacyFilter.isCoveredScreen(nodes, "com.example.app"))
        assertTrue(ScreenPrivacyFilter.isCoveredScreen(emptyList(), "com.google.android.apps.authenticator2"))
        val safe = ScreenPrivacyFilter.safeTextLines(nodes)
        assertFalse(safe.contains("hunter2"))
        assertTrue(safe.contains("[PASSWORD_FIELD_REDACTED]"))
    }

    @Test
    fun reminderAlarmsDedupeEvaluateLateWindowAndAdvanceRecurring() {
        val now = 1_000_000L
        var list = listOf(
            ReminderAlarms.Entry("r1", "Water", now - 60_000L, recurringDaily = true),
            ReminderAlarms.Entry("r2", "Old", now - (ReminderAlarms.LATE_MS + 1_000L)),
            ReminderAlarms.Entry("r3", "Later", now + 60_000L),
        )
        list = ReminderAlarms.upsert(list, ReminderAlarms.Entry("r3", "Later Updated", now + 120_000L))
        assertEquals(3, list.size)

        val plan = ReminderAlarms.evaluate(list, now)
        assertEquals(listOf("r1"), plan.fireNow.map { it.id })
        assertEquals(listOf("r2"), plan.droppedLate.map { it.id })
        assertEquals(listOf("r3"), plan.future.map { it.id })

        val advanced = ReminderAlarms.advanceAfterFire(list, setOf("r1", "r2"))
        assertEquals(2, advanced.size)
        assertTrue(advanced.first { it.id == "r1" }.triggerAtMs > now)
    }

    @Test
    fun planCoreBlocksProhibitedStepsAndRequiresApprovalForSensitiveSteps() {
        val ok = PlanCore.validate(
            listOf(
                PlanCore.Step("s1", "open_app", "WhatsApp"),
                PlanCore.Step("s2", "send_whatsapp", "Mom"),
            ),
        )
        assertTrue(ok.ok)
        assertEquals(listOf("s2"), ok.requiresApproval)

        val blocked = PlanCore.validate(
            listOf(PlanCore.Step("s1", "extract_otp", "")),
        )
        assertFalse(blocked.ok)
        assertEquals(listOf("s1"), blocked.blocked)
    }

    @Test
    fun reminderAlarmsJsonRoundTripsCleanly() {
        val items = listOf(
            ReminderAlarms.Entry("r1", "Take vitamins", 1_750_000_000_000L, recurringDaily = true),
            ReminderAlarms.Entry("r2", "Call dentist", 1_750_005_000_000L, recurringDaily = false),
        )
        val parsed = ReminderAlarms.fromJson(ReminderAlarms.toJson(items))
        assertEquals(items, parsed)
    }
}
