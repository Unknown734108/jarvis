package com.jarvis.phone

import android.content.Context
import androidx.room.Dao
import androidx.room.Database
import androidx.room.Entity
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.Room
import androidx.room.RoomDatabase

/**
 * Isolated Room database (`astra_event_log.db`) for Track 7 EventLog.
 * Intentionally separate from `AutonomyTaskStore` so Phase 3 introduces zero
 * destructive schema migrations to existing task persistence.
 */
@Entity(tableName = "event_log")
internal data class EventLogEntity(
    @PrimaryKey val id: String,
    val tsMs: Long,
    val category: String,
    val title: String,
    val detail: String,
    val outcome: String,
)

@Dao
internal interface EventLogDao {
    @Insert(onConflict = OnConflictStrategy.REPLACE)
    fun insert(entry: EventLogEntity)

    @Query("SELECT * FROM event_log WHERE tsMs >= :sinceMs ORDER BY tsMs DESC LIMIT :limit")
    fun listSince(sinceMs: Long, limit: Int = 200): List<EventLogEntity>

    @Query("DELETE FROM event_log WHERE tsMs < :cutoffMs")
    fun deleteOlderThan(cutoffMs: Long): Int

    @Query("DELETE FROM event_log WHERE id = :id")
    fun deleteById(id: String): Int

    @Query("DELETE FROM event_log")
    fun clearAll()
}

@Database(entities = [EventLogEntity::class], version = 1, exportSchema = false)
internal abstract class EventLogDatabase : RoomDatabase() {
    abstract fun dao(): EventLogDao

    companion object {
        const val DB_NAME = "astra_event_log.db"

        @Volatile
        private var instance: EventLogDatabase? = null

        fun get(context: Context): EventLogDatabase =
            instance ?: synchronized(this) {
                instance ?: Room.databaseBuilder(
                    context.applicationContext,
                    EventLogDatabase::class.java,
                    DB_NAME,
                ).build().also { instance = it }
            }
    }
}
