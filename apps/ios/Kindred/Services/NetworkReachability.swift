import Foundation
import Network

/// Whether the current path is one the household is happy to upload originals
/// over. "Only on Wi-Fi" is a real constraint, not a label: a full-resolution
/// video over cellular is somebody's data plan.
@Observable
@MainActor
final class NetworkReachability {
    static let shared = NetworkReachability()

    private(set) var isConnected = false
    private(set) var isUnmetered = false
    private(set) var backupConnection = "unknown"
    private(set) var isConstrained = false

    private let monitor = NWPathMonitor()

    private init() {
        monitor.pathUpdateHandler = { [weak self] path in
            let connected = path.status == .satisfied
            let unmetered = connected && !path.isExpensive && !path.isConstrained && !path.usesInterfaceType(.cellular)
            let connection: String
            if path.status != .satisfied { connection = "offline" }
            else if path.usesInterfaceType(.cellular) { connection = "cellular" }
            else if path.usesInterfaceType(.wifi) { connection = "wifi" }
            else { connection = "other" }
            let constrained = path.isConstrained
            Task { @MainActor in
                guard let self else { return }
                let connectionRecovered = (connected && !self.isConnected) || (unmetered && !self.isUnmetered)
                self.isConnected = connected
                self.isUnmetered = unmetered
                self.backupConnection = connection
                self.isConstrained = constrained
                if connectionRecovered { SyncManager.shared.resumeBackupInForeground(scanForNewPhotos: true) }
            }
        }
        monitor.start(queue: DispatchQueue(label: "com.kindlingsignal.kindred.reachability"))
    }
}
