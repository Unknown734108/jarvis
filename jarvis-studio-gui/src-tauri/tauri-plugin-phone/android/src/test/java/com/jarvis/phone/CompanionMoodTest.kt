package com.jarvis.phone

import org.junit.Assert.assertEquals
import org.junit.Test

class CompanionMoodTest {

    @Test
    fun enforcesStrictOperationalPrecedence() {
        assertEquals(
            CompanionMood.Mood.STOPPING,
            CompanionMood.resolve(
                CompanionMood.Signals(
                    stopping = true,
                    guardedScreen = true,
                    awaitingApproval = true,
                    stuckError = true,
                    lookingOrListening = true,
                    working = true,
                ),
            ),
        )
        assertEquals(
            CompanionMood.Mood.GUARDED,
            CompanionMood.resolve(
                CompanionMood.Signals(guardedScreen = true, working = true),
            ),
        )
        assertEquals(
            CompanionMood.Mood.WAITING,
            CompanionMood.resolve(
                CompanionMood.Signals(awaitingApproval = true, lookingOrListening = true),
            ),
        )
        assertEquals(
            CompanionMood.Mood.STUCK,
            CompanionMood.resolve(
                CompanionMood.Signals(stuckError = true, working = true),
            ),
        )
        assertEquals(
            CompanionMood.Mood.LOOKING,
            CompanionMood.resolve(
                CompanionMood.Signals(lookingOrListening = true, working = true),
            ),
        )
        assertEquals(
            CompanionMood.Mood.WORKING,
            CompanionMood.resolve(CompanionMood.Signals(working = true)),
        )
        assertEquals(CompanionMood.Mood.IDLE, CompanionMood.resolve(CompanionMood.Signals()))
    }
}
