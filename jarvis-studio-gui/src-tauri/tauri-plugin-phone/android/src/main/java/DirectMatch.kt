package com.jarvis.phone

import java.util.Locale

/**
 * The pure halves of DirectActions — picking a contact and matching a notification
 * to a person — kept free of Android types so the JVM tests can drive them.
 */
internal object DirectMatch {

    /** One phone row from ContactsContract. */
    data class PhoneRow(
        val contactId: Long,
        val name: String,
        val number: String,
        val superPrimary: Boolean,
        val mobile: Boolean,
    )

    sealed class Pick {
        data class One(val name: String, val number: String) : Pick()
        data class Ambiguous(val names: List<String>) : Pick()
        object None : Pick()
    }

    private fun norm(s: String) = s.trim().lowercase(Locale.ROOT).replace(Regex("\\s+"), " ")

    /** Common family/role aliases folded so "mother" matches "Mom" without a guess when exact hits exist. */
    private val ALIAS_GROUPS = listOf(
        setOf("mom", "mother", "mama", "maa", "mummy", "ammi"),
        setOf("dad", "father", "papa", "baba", "abba"),
        setOf("sis", "sister", "didi"),
        setOf("bro", "brother", "bhaiya"),
    )

    private val EMERGENCY_NUMBERS = setOf(
        "911", "112", "100", "101", "102", "108", "999", "000", "1098", "181",
    )

    private fun canonicalAlias(word: String): String =
        ALIAS_GROUPS.firstOrNull { word in it }?.first() ?: word

    private fun foldAliases(s: String): String =
        norm(s).split(' ').filter { it.isNotEmpty() }.joinToString(" ") { canonicalAlias(it) }

    /** Levenshtein edit distance (used only for suggestions / closest(), never auto-send). */
    fun editDistance(a: String, b: String): Int {
        val x = norm(a)
        val y = norm(b)
        if (x == y) return 0
        if (x.isEmpty()) return y.length
        if (y.isEmpty()) return x.length
        val prev = IntArray(y.length + 1) { it }
        val cur = IntArray(y.length + 1)
        for (i in x.indices) {
            cur[0] = i + 1
            for (j in y.indices) {
                val cost = if (x[i] == y[j]) 0 else 1
                cur[j + 1] = minOf(cur[j] + 1, prev[j + 1] + 1, prev[j] + cost)
            }
            cur.copyInto(prev)
        }
        return prev[y.length]
    }

    /** Return up to `limit` close contact-name suggestions for typo recovery ("did you mean ...?"). */
    fun closest(query: String, rows: List<PhoneRow>, maxDistance: Int = 2, limit: Int = 3): List<String> {
        val q = foldAliases(query)
        if (q.isEmpty()) return emptyList()
        return rows
            .map { it.name.trim() }
            .distinct()
            .map { name -> name to minOf(editDistance(name, q), editDistance(foldAliases(name), q)) }
            .filter { it.second in 1..maxDistance }
            .sortedBy { it.second }
            .take(limit)
            .map { it.first }
    }

    /** 0 = exact, 1 = alias exact or word prefix, 2 = contains, -1 = no match. */
    private fun rank(name: String, query: String): Int {
        val n = norm(name)
        val q = norm(query)
        if (q.isEmpty()) return -1
        return when {
            n == q -> 0
            foldAliases(n) == foldAliases(q) -> 1
            n.startsWith(q) || n.split(' ').any { it.startsWith(q) } -> 1
            n.contains(q) -> 2
            else -> -1
        }
    }

    /**
     * The best contact for what the user said. Only the best rank counts: an exact
     * "Mom" beats "Mom Office", but two exact or two prefix hits are a question for the
     * user, never a guess — a message to the wrong person can't be unsent.
     */
    fun pickContact(query: String, rows: List<PhoneRow>): Pick {
        val scored = rows.map { it to rank(it.name, query) }.filter { it.second >= 0 }
        if (scored.isEmpty()) return Pick.None
        val best = scored.minOf { it.second }
        val contacts = scored.filter { it.second == best }.map { it.first }.groupBy { it.contactId }
        if (contacts.size > 1) {
            return Pick.Ambiguous(contacts.values.map { it.first().name }.distinct().take(5))
        }
        val numbers = contacts.values.first()
        val chosen = numbers.firstOrNull { it.superPrimary }
            ?: numbers.firstOrNull { it.mobile }
            ?: numbers.first()
        return Pick.One(chosen.name, chosen.number)
    }

    /** A spoken or typed phone number rather than a name. */
    fun looksLikeNumber(s: String): Boolean {
        val t = s.trim()
        return t.isNotEmpty() && t.all { it.isDigit() || it in "+-() ." } && t.count { it.isDigit() } >= 5
    }

    /** True for well-known emergency numbers (never silently auto-dial without direct user intent). */
    fun isWellKnownEmergencyNumber(number: String): Boolean {
        val digits = number.filter { it.isDigit() }
        return digits in EMERGENCY_NUMBERS
    }

    /**
     * Is this notification title the person (or group)? Apps decorate it: "Mom (2
     * messages)", "Mom:". Exact after stripping that, never a substring — "Al" must not
     * reply to "Alice", and "Mom @ Family" is the Family group, not a chat with Mom.
     */
    fun titleMatches(title: String, person: String): Boolean {
        val p = norm(person)
        if (p.isEmpty()) return false
        val t = norm(title)
            .replace(Regex("\\s*\\(\\d+ (new )?messages?\\)$"), "")
            .removeSuffix(":")
            .trim()
        return t == p
    }
}
