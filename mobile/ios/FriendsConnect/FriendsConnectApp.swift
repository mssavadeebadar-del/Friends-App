import SwiftUI

@main
struct FriendsConnectApp: App {
    var body: some Scene {
        WindowGroup {
            MainTabView()
        }
    }
}

struct MainTabView: View {
    var body: some View {
        TabView {
            RandomFriendsView()
                .tabItem { Label("Friends", systemImage: "phone.fill") }

            VStack(spacing: 8) {
                Text("Location-Based Events")
                    .font(.headline)
                Text("Connects to GET /api/events?lat=&lng=")
                    .foregroundColor(.secondary)
            }
            .tabItem { Label("Events", systemImage: "calendar") }

            CelebritiesView(isPremium: false)
                .tabItem { Label("Celebrities", systemImage: "star.fill") }

            VStack(spacing: 8) {
                Text("Customer Support")
                    .font(.headline)
                Text("Text Chat + Audio Call only (No Video)")
                    .foregroundColor(.secondary)
            }
            .tabItem { Label("Support", systemImage: "bubble.left.and.bubble.right") }
        }
    }
}

struct RandomFriendsView: View {
    var body: some View {
        VStack(spacing: 14) {
            Text("Random Friend Audio Connect")
                .font(.title2).bold()
            Text("Audio Only · Video disabled (canPublishVideo = false)")
                .font(.subheadline)
                .foregroundColor(.secondary)
            Button("Connect Random Friend (Audio)") {
                try? CallingMatrix.validate(scope: .randomFriend, mode: .audio, isPremium: false)
                // Join POST /api/random/join + CallKit + LiveKit/Agora audio-only session
            }
            .buttonStyle(.borderedProminent)
        }
        .padding()
    }
}

struct CelebritiesView: View {
    let isPremium: Bool

    var body: some View {
        VStack(spacing: 14) {
            Text("Celebrities (Audio + Video)")
                .font(.title2).bold()
            Text("Premium plan required. Serial/queue booking supported.")
                .font(.subheadline)
                .foregroundColor(.secondary)
            HStack(spacing: 12) {
                Button("Audio Call") {
                    try? CallingMatrix.validate(scope: .celebrity, mode: .audio, isPremium: isPremium)
                }
                .buttonStyle(.bordered)

                Button("Video Call") {
                    try? CallingMatrix.validate(scope: .celebrity, mode: .video, isPremium: isPremium)
                }
                .buttonStyle(.borderedProminent)
            }
        }
        .padding()
    }
}
