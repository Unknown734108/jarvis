package com.jarvis.phone

/**
 * Pure JVM multi-step plan validator & safety gate (Track 5).
 * Pure Kotlin replacement without transplanting the upstream Rust/WASM core.
 */
internal object PlanCore {
    enum class Risk { LOW, CONFIRM, BLOCKED }

    data class Step(
        val id: String,
        val action: String,
        val target: String = "",
        val risk: Risk = Risk.LOW,
    )

    data class Validation(
        val ok: Boolean,
        val reason: String,
        val requiresApproval: List<String>,
        val blocked: List<String>,
    )

    const val DEFAULT_MAX_STEPS = 8

    private val BLOCKED_ACTIONS = setOf(
        "bypass_lockscreen",
        "extract_otp",
        "secret_record",
        "transfer_money",
        "disable_security",
    )

    private val CONFIRM_ACTIONS = setOf(
        "send_sms",
        "send_whatsapp",
        "place_call",
        "delete_file",
        "uninstall_app",
    )

    fun classifyAction(action: String): Risk {
        val a = action.trim().lowercase()
        return when {
            a in BLOCKED_ACTIONS -> Risk.BLOCKED
            a in CONFIRM_ACTIONS -> Risk.CONFIRM
            else -> Risk.LOW
        }
    }

    /** Validate a proposed multi-step phone automation plan before execution. */
    fun validate(steps: List<Step>, maxSteps: Int = DEFAULT_MAX_STEPS): Validation {
        if (steps.isEmpty()) return Validation(false, "Plan has no steps.", emptyList(), emptyList())
        if (steps.size > maxSteps) {
            return Validation(false, "Plan exceeds max step budget ($maxSteps).", emptyList(), emptyList())
        }
        val blocked = mutableListOf<String>()
        val approvals = mutableListOf<String>()
        for (s in steps) {
            val effective = maxOf(s.risk, classifyAction(s.action))
            if (effective == Risk.BLOCKED) blocked.add(s.id)
            else if (effective == Risk.CONFIRM) approvals.add(s.id)
        }
        if (blocked.isNotEmpty()) {
            return Validation(false, "Plan contains prohibited step(s).", approvals, blocked)
        }
        return Validation(true, "ok", approvals, emptyList())
    }
}
