package com.jarvis.phone

/**
 * Pure JVM native companion mood priority resolver (Track 9).
 * Enforces strict operational precedence:
 *   STOPPING > GUARDED > WAITING > STUCK > LOOKING > WORKING > IDLE
 * Maps truthfully to ASTRA's 11-state Blip UI without hiding safety states.
 */
internal object CompanionMood {
    enum class Mood(val blipState: String, val reason: String) {
        STOPPING("attention", "Stopping active action on user command."),
        GUARDED("attention", "Paused on a sensitive or password-protected screen."),
        WAITING("attention", "Waiting for your approval or input."),
        STUCK("thinking", "Blocked on an error or missing permission."),
        LOOKING("listening", "Inspecting screen or listening for speech."),
        WORKING("processing", "Executing a step you requested."),
        IDLE("idle", "Ready and standing by."),
    }

    data class Signals(
        val stopping: Boolean = false,
        val guardedScreen: Boolean = false,
        val awaitingApproval: Boolean = false,
        val stuckError: Boolean = false,
        val lookingOrListening: Boolean = false,
        val working: Boolean = false,
    )

    fun resolve(signals: Signals): Mood = when {
        signals.stopping -> Mood.STOPPING
        signals.guardedScreen -> Mood.GUARDED
        signals.awaitingApproval -> Mood.WAITING
        signals.stuckError -> Mood.STUCK
        signals.lookingOrListening -> Mood.LOOKING
        signals.working -> Mood.WORKING
        else -> Mood.IDLE
    }
}
