package com.jarvis.phone

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Calendar
import java.util.TimeZone

class ProactivePolicyCoreTest {

    private val utc = TimeZone.getTimeZone("UTC")

    private fun at(hour: Int, minute: Int, day: Int = 30): Long =
        Calendar.getInstance(utc).apply {
            set(2026, Calendar.DECEMBER, day, hour, minute, 0)
            set(Calendar.MILLISECOND, 0)
        }.timeInMillis

    @Test
    fun respectsQuietHoursMidnightWrapAndPrivacyMode() {
        val cfg = ProactivePolicyCore.Config(
            enabled = true,
            privacyMode = false,
            autonomousCallingOptIn = true,
            quietStartMinutes = 22 * 60,
            quietEndMinutes = 7 * 60 + 30,
        )
        assertTrue(ProactivePolicyCore.isInQuietHours(cfg, at(23, 15), utc))
        assertTrue(ProactivePolicyCore.isInQuietHours(cfg, at(6, 45), utc))
        assertFalse(ProactivePolicyCore.isInQuietHours(cfg, at(14, 0), utc))

        val normal = ProactivePolicyCore.Trigger("t1", "k1", "reminder", "Water", ProactivePolicyCore.Severity.NORMAL, at(22, 0), at(23, 0))
        val dQuiet = ProactivePolicyCore.evaluate(normal, cfg, ProactivePolicyCore.HistoryState(), at(23, 15), utc)
        assertEquals(ProactivePolicyCore.Disposition.SUPPRESSED, dQuiet.disposition)

        val privCfg = cfg.copy(privacyMode = true)
        val crit = normal.copy(id = "t2", dedupeKey = "k2", severity = ProactivePolicyCore.Severity.CRITICAL)
        val dPriv = ProactivePolicyCore.evaluate(crit, privCfg, ProactivePolicyCore.HistoryState(), at(14, 0), utc)
        assertEquals(ProactivePolicyCore.Disposition.SUPPRESSED, dPriv.disposition)
    }

    @Test
    fun gatesAutonomousCallsByOptInAndHourlyDailyCaps() {
        val now = at(14, 0)
        val crit = ProactivePolicyCore.Trigger("c1", "kc1", "security", "Critical alert", ProactivePolicyCore.Severity.CRITICAL, now - 5_000, now - 1_000)

        // Default opt-in is false: never autonomous-call!
        val noOptIn = ProactivePolicyCore.evaluate(crit, ProactivePolicyCore.Config(autonomousCallingOptIn = false), ProactivePolicyCore.HistoryState(), now, utc)
        assertEquals(ProactivePolicyCore.Disposition.NOTIFICATION, noOptIn.disposition)

        // Opt-in enabled, under caps: eligible.
        val optInCfg = ProactivePolicyCore.Config(autonomousCallingOptIn = true, maxCallsPerHour = 1, maxCallsPerDay = 2)
        val allowed = ProactivePolicyCore.evaluate(crit, optInCfg, ProactivePolicyCore.HistoryState(), now, utc)
        assertEquals(ProactivePolicyCore.Disposition.CALL_ELIGIBLE, allowed.disposition)

        // Hourly cap hit: downgrades honestly to notification.
        val histHour = ProactivePolicyCore.HistoryState(callTimestampsMs = listOf(now - 10 * 60_000L))
        val capped = ProactivePolicyCore.evaluate(crit, optInCfg, histHour, now, utc)
        assertEquals(ProactivePolicyCore.Disposition.NOTIFICATION, capped.disposition)
    }

    @Test
    fun deduplicatesReplayedTriggersAndSerializesSafely() {
        val now = at(15, 0)
        val trig = ProactivePolicyCore.Trigger("d1", "dup-key", "mission", "Mission done", ProactivePolicyCore.Severity.HIGH, now - 5_000, now - 1_000)
        val hist = ProactivePolicyCore.HistoryState(firedKeys = mapOf("dup-key" to now - 60_000L))
        val dup = ProactivePolicyCore.evaluate(trig, ProactivePolicyCore.Config(cooldownMs = 30 * 60_000L), hist, now, utc)
        assertEquals(ProactivePolicyCore.Disposition.SUPPRESSED, dup.disposition)

        val roundTrip = ProactivePolicyCore.triggersFromJson(ProactivePolicyCore.triggersToJson(listOf(trig)))
        assertEquals(listOf(trig), roundTrip)
    }
}
