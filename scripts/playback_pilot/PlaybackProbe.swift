import AVKit
import UIKit

// A separate simulator app. The SundayRoll production target is unchanged.
@main
final class PlaybackProbe: UIResponder, UIApplicationDelegate {
    var window: UIWindow?
    private var timer: Timer?
    private var resultFile: URL?
    private var player: AVPlayer?
    private var started = 0.0
    private var firstPlay: Double?
    private var last: Double = 0
    private var lastProgressWall: Double = 0
    private var lastStallWall: Double?
    private var stallSeconds = 0.0
    private var stalls = 0
    private var heights: [Int: Double] = [:]

    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        let args = ProcessInfo.processInfo.arguments
        guard args.count == 2, let url = URL(string: args[1]),
              url.scheme == "http", url.host == "127.0.0.1",
              url.pathComponents.count == 5 else { return false }
        let directory = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        resultFile = directory.appendingPathComponent("result-\(url.pathComponents[2]).json")
        let player = AVPlayer(url: url)
        let controller = AVPlayerViewController()
        controller.player = player
        controller.showsPlaybackControls = false
        let window = UIWindow(frame: UIScreen.main.bounds)
        window.rootViewController = controller
        window.makeKeyAndVisible()
        self.window = window
        self.player = player
        started = ProcessInfo.processInfo.systemUptime
        player.play()
        timer = Timer.scheduledTimer(withTimeInterval: 0.05, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.sample() }
        }
        return true
    }

    private func sample() {
        guard let player, let item = player.currentItem else { return }
        let wall = ProcessInfo.processInfo.systemUptime - started
        let position = player.currentTime().seconds
        if position.isFinite, position > last + 0.005 {
            if firstPlay == nil {
                firstPlay = wall
            }
            if let stallStart = lastStallWall {
                stallSeconds += wall - stallStart
                lastStallWall = nil
            }
            let height = item.presentationSize.height
            if height.isFinite, height > 0 {
                heights[Int(height), default: 0] += position - last
            }
            lastProgressWall = wall
            last = position
        } else if firstPlay != nil, lastStallWall == nil, wall - lastProgressWall >= 0.25 {
            lastStallWall = lastProgressWall
            stalls += 1
        }

        var outcome: String?
        if position.isFinite, position >= 20 { outcome = "complete" }
        else if item.status == .failed { outcome = "failed" }
        else if wall >= 55 { outcome = "timeout" }
        guard let outcome else { return }

        timer?.invalidate()
        player.pause()
        let events = item.accessLog()?.events ?? []
        let variants = events.compactMap { event -> [String: Any]? in
            guard event.indicatedBitrate > 0 else { return nil }
            return ["indicatedMbps": event.indicatedBitrate / 1_000_000,
                    "observedMbps": event.observedBitrate / 1_000_000]
        }
        let result: [String: Any] = [
            "result": outcome,
            "startupSeconds": firstPlay.map { $0 as Any } ?? NSNull(),
            "mediaSeconds": last,
            "stallCount": stalls,
            "stallSeconds": stallSeconds + (lastStallWall.map { wall - $0 } ?? 0),
            "resolutionSeconds": heights.reduce(into: [String: Double]()) { $0[String($1.key)] = $1.value },
            "variants": variants,
            "error": item.error?.localizedDescription ?? ""
        ]
        if let data = try? JSONSerialization.data(withJSONObject: result, options: .sortedKeys),
           let text = String(data: data, encoding: .utf8) {
            if let resultFile {
                try? data.write(to: resultFile, options: .atomic)
            }
            print("PLAYBACK_RESULT " + text)
        }
    }
}
