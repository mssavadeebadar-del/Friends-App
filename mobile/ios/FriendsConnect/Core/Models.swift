import Foundation

enum UserRole: String, Codable {
    case normal
    case organization
    case celebrity
    case support
    case superAdmin = "super_admin"
}

enum CallScope: String, Codable {
    case randomFriend = "random_friend"
    case celebrity
    case support
}

enum MediaMode: String, Codable {
    case audio
    case video
}

enum CallValidationError: Error, LocalizedError {
    case videoNotAllowed(CallScope)
    case premiumRequired

    var errorDescription: String? {
        switch self {
        case .videoNotAllowed(let scope):
            return "Video calls are not permitted for \(scope.rawValue). Only celebrity calls allow video."
        case .premiumRequired:
            return "Active Premium plan is required to call celebrities."
        }
    }
}

/// Enforces the platform Calling & Chat Matrix on Native iOS:
/// - Normal User <-> Normal User (Random Friend): AUDIO only
/// - Normal User (Premium) <-> Celebrity: AUDIO and VIDEO
/// - User / Celebrity / Organization <-> Support: TEXT CHAT and AUDIO only
enum CallingMatrix {
    static func isVideoAllowed(for scope: CallScope) -> Bool {
        scope == .celebrity
    }

    static func isTextChatAllowed(for scope: CallScope) -> Bool {
        scope == .support
    }

    static func validate(scope: CallScope, mode: MediaMode, isPremium: Bool) throws {
        if mode == .video && !isVideoAllowed(for: scope) {
            throw CallValidationError.videoNotAllowed(scope)
        }
        if scope == .celebrity && !isPremium {
            throw CallValidationError.premiumRequired
        }
    }
}

struct UserProfile: Codable, Identifiable {
    let id: String
    let phone: String
    let displayName: String
    let role: UserRole
    let isPremium: Bool
    let status: String
}

struct EventItem: Codable, Identifiable {
    let id: String
    let title: String
    let venue: String
    let city: String
    let priceInr: Double
    let availableTickets: Int
    let distanceKm: Double?
}

struct CelebrityItem: Codable, Identifiable {
    let id: String
    let displayName: String
    let category: String
    let bio: String
    let isOnline: Bool
    let acceptsAudio: Bool
    let acceptsVideo: Bool
    let queueCount: Int
}
