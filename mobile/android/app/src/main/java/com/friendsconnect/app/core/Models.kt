package com.friendsconnect.app.core

enum class UserRole {
    NORMAL, ORGANIZATION, CELEBRITY, SUPPORT, SUPER_ADMIN
}

enum class CallScope {
    RANDOM_FRIEND,
    CELEBRITY,
    SUPPORT
}

enum class MediaMode {
    AUDIO,
    VIDEO
}

/**
 * Enforces the platform Calling & Chat Matrix on Native Android:
 * - Normal User <-> Normal User (Random Friend): AUDIO only
 * - Normal User (Premium) <-> Celebrity: AUDIO and VIDEO
 * - User / Celebrity / Organization <-> Support: TEXT CHAT and AUDIO only
 */
object CallingMatrix {
    fun isVideoAllowed(scope: CallScope): Boolean = scope == CallScope.CELEBRITY

    fun isTextChatAllowed(scope: CallScope): Boolean = scope == CallScope.SUPPORT

    fun validateCall(scope: CallScope, mode: MediaMode, isPremium: Boolean): Result<Unit> {
        if (mode == MediaMode.VIDEO && !isVideoAllowed(scope)) {
            return Result.failure(
                IllegalArgumentException("Video calls are only permitted for Celebrity calls.")
            )
        }
        if (scope == CallScope.CELEBRITY && !isPremium) {
            return Result.failure(
                IllegalStateException("Active Premium plan required for Celebrity calls.")
            )
        }
        return Result.success(Unit)
    }
}

data class UserProfile(
    val id: String,
    val phone: String,
    val displayName: String,
    val role: UserRole,
    val isPremium: Boolean,
    val status: String
)

data class EventItem(
    val id: String,
    val title: String,
    val venue: String,
    val city: String,
    val priceInr: Double,
    val availableTickets: Int,
    val distanceKm: Double?
)

data class CelebrityItem(
    val id: String,
    val displayName: String,
    val category: String,
    val bio: String,
    val isOnline: Boolean,
    val acceptsAudio: Boolean,
    val acceptsVideo: Boolean,
    val queueCount: Int
)
