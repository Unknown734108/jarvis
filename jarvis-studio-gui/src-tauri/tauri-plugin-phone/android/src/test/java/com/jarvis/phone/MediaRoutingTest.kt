package com.jarvis.phone

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MediaRoutingTest {
    @Test
    fun `routes regular youtube requests to YouTube video app`() {
        for (input in listOf("youtube", "YouTube", "yt", "youtube video")) {
            val target = MediaRouting.resolve(input) { true }
            assertEquals(input, MediaRouting.YOUTUBE, target.pkg)
            assertEquals("YouTube", target.label)
            assertTrue(target.isVideo)
        }
    }

    @Test
    fun `routes youtube music requests separately to YouTube Music`() {
        for (input in listOf("youtube_music", "youtube music", "yt music", "ytmusic")) {
            val target = MediaRouting.resolve(input) { true }
            assertEquals(input, MediaRouting.YT_MUSIC, target.pkg)
            assertEquals("YouTube Music", target.label)
            assertFalse(target.isVideo)
        }
    }

    @Test
    fun `routes spotify and empty default to music players`() {
        val spotify = MediaRouting.resolve("spotify") { true }
        assertEquals(MediaRouting.SPOTIFY, spotify.pkg)
        assertFalse(spotify.isVideo)

        val fallback = MediaRouting.resolve("") { it == MediaRouting.YT_MUSIC }
        assertEquals(MediaRouting.YT_MUSIC, fallback.pkg)
        assertFalse(fallback.isVideo)
    }
}
