package com.jarvis.phone

/**
 * Pure JVM privacy filter for Accessibility screen trees (Track 4 / Track 11).
 * Screens out password fields and detects sensitive auth/banking packages so
 * private credentials are never forwarded into cloud vision or LLM prompts.
 */
internal object ScreenPrivacyFilter {
    data class NodeSummary(
        val text: String,
        val description: String = "",
        val isPassword: Boolean = false,
        val packageName: String = "",
    )

    private val SENSITIVE_PACKAGE_HINTS = listOf(
        "authenticator",
        "keyguard",
        "biometric",
        "credential",
        "password",
        "1password",
        "bitwarden",
        "keepass",
        "pay",
        "bank",
        "upi",
        "gpay",
        "phonepe",
        "paytm",
    )

    fun isSensitivePackage(pkg: String): Boolean {
        val lower = pkg.trim().lowercase()
        if (lower.isEmpty()) return false
        return SENSITIVE_PACKAGE_HINTS.any { lower.contains(it) }
    }

    /** True when the current screen appears covered by a password/auth/payment surface. */
    fun isCoveredScreen(nodes: List<NodeSummary>, activePackage: String = ""): Boolean {
        if (isSensitivePackage(activePackage)) return true
        return nodes.any { it.isPassword }
    }

    /** Extract non-password visible text lines, redacting password nodes explicitly. */
    fun safeTextLines(nodes: List<NodeSummary>, maxLines: Int = 120): List<String> {
        val out = mutableListOf<String>()
        for (n in nodes) {
            if (out.size >= maxLines) break
            if (n.isPassword) {
                out.add("[PASSWORD_FIELD_REDACTED]")
                continue
            }
            val label = n.text.ifBlank { n.description }.trim()
            if (label.isNotEmpty()) out.add(label.take(240))
        }
        return out
    }
}
