package com.friendsconnect.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.friendsconnect.app.core.CallScope
import com.friendsconnect.app.core.CallingMatrix
import com.friendsconnect.app.core.MediaMode

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            MaterialTheme {
                FriendsConnectApp()
            }
        }
    }
}

@Composable
fun FriendsConnectApp() {
    var selectedTab by remember { mutableStateOf(0) }
    val tabs = listOf("Friends", "Events", "Celebrities", "Support")

    Scaffold(
        bottomBar = {
            NavigationBar {
                tabs.forEachIndexed { index, title ->
                    NavigationBarItem(
                        selected = selectedTab == index,
                        onClick = { selectedTab = index },
                        icon = {},
                        label = { Text(title) }
                    )
                }
            }
        }
    ) { padding ->
        Box(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .padding(16.dp)
        ) {
            when (selectedTab) {
                0 -> RandomFriendsScreen()
                1 -> PlaceholderScreen("Location-Based Events", "Connects to GET /api/events?lat=&lng=")
                2 -> CelebritiesScreen(isPremium = false)
                3 -> PlaceholderScreen("Customer Support", "Text Chat + Audio Call only (No Video)")
            }
        }
    }
}

@Composable
fun RandomFriendsScreen() {
    Column(
        modifier = Modifier.fillMaxSize(),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Text("Random Friend Audio Connect", style = MaterialTheme.typography.headlineSmall)
        Spacer(Modifier.height(8.dp))
        Text("Audio Only · Video disabled (canPublishVideo = false)")
        Spacer(Modifier.height(20.dp))
        Button(onClick = {
            CallingMatrix.validateCall(CallScope.RANDOM_FRIEND, MediaMode.AUDIO, isPremium = false)
            // Join POST /api/random/join + LiveKit/Agora audio-only session
        }) {
            Text("Connect Random Friend (Audio)")
        }
    }
}

@Composable
fun CelebritiesScreen(isPremium: Boolean) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Celebrities (Audio + Video)", style = MaterialTheme.typography.headlineSmall)
        Text("Premium plan required. Serial/queue booking supported.")
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(onClick = {
                CallingMatrix.validateCall(CallScope.CELEBRITY, MediaMode.AUDIO, isPremium)
            }) {
                Text("Audio Call")
            }
            Button(onClick = {
                CallingMatrix.validateCall(CallScope.CELEBRITY, MediaMode.VIDEO, isPremium)
            }) {
                Text("Video Call")
            }
        }
    }
}

@Composable
fun PlaceholderScreen(title: String, subtitle: String) {
    Column(
        modifier = Modifier.fillMaxSize(),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Text(title, style = MaterialTheme.typography.headlineSmall)
        Spacer(Modifier.height(8.dp))
        Text(subtitle)
    }
}
