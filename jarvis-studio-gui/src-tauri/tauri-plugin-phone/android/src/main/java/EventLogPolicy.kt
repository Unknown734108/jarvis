package com.jarvis.phone

/**
 * Pure JVM policy for ASTRA's isolated EventLog ("What Did I Miss?", Track 7).
 * Redacts OTPs, API keys, and card-like digits before persistence and computes
 * retention pruning and concise catch-up summaries.
 */
internal object EventLogPolicy {
    const val MAX_EVENTS = 1_000
    const val RETENTION_MS = 30L * 24 * 60 * 60 * 1_000L

    enum class Category { TASK, MISSION, APPROVAL, REMINDER, SYSTEM, NOTIFICATION }

    data class EventEntry(
        val id: String,
        val tsMs: Long,
        val category: Category,
        val title: String,
        val detail: String,
        val outcome: String = "info",
    )

    private val REDACT_PATTERNS = listOf(
        Regex("\\b(?:otp|pin|code|password|passcode|token|secret)\\s*[:=-]?\\s*\\d{4,8}\\b", RegexOption.IGNORE_CASE) to "[REDACTED_CODE]",
        Regex("\\bAIza[0-9A-Za-z_-]{20,}\\b") to "[REDACTED_KEY]",
        Regex("\\bgsk_[0-9A-Za-z]{20,}\\b") to "[REDACTED_KEY]",
        Regex("\\bsk-[0-9A-Za-z_-]{20,}\\b") to "[REDACTED_KEY]",
        Regex("\\b(?:\\d[ -]*?){13,19}\\b") to "[REDACTED_CARD]",
    )

    fun redact(text: String): String {
        var out = text
        for ((re, repl) in REDACT_PATTERNS) {
            out = out.replace(re, repl)
        }
        return out.take(400)
    }

    /** Keep only events newer than `nowMs - RETENTION_MS` and at most `MAX_EVENTS`. */
    fun prune(events: List<EventEntry>, nowMs: Long): List<EventEntry> {
        val cutoff = nowMs - RETENTION_MS
        return events
            .filter { it.tsMs >= cutoff }
            .sortedByDescending { it.tsMs }
            .take(MAX_EVENTS)
    }

    /** Build an honest "What did I miss?" summary covering events since `sinceMs`. */
    fun summarizeSince(events: List<EventEntry>, sinceMs: Long): String {
        val recent = events.filter { it.tsMs >= sinceMs }.sortedByDescending { it.tsMs }
        if (recent.isEmpty()) return "Nothing missed in this period."
        val counts = recent.groupingBy { it.category }.eachCount()
        val parts = counts.entries
            .sortedByDescending { it.value }
            .joinToString(", ") { "${it.value} ${it.key.name.lowercase()}(s)" }
        val failures = recent.count { it.outcome.equals("failed", ignoreCase = true) }
        val pending = recent.count { it.category == Category.APPROVAL && it.outcome == "pending" }
        val notes = buildList {
            if (pending > 0) add("$pending awaiting approval")
            if (failures > 0) add("$failures failed")
        }
        val tail = if (notes.isNotEmpty()) " (${notes.joinToString(", ")})." else "."
        return "${recent.size} event(s): $parts$tail"
    }
}
