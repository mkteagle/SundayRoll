import AVKit
import SwiftUI

struct TVPlayback: Identifiable {
    let id = UUID()
    let photos: [LibraryPhoto]
    var index = 0
    var autoplay = false
    var slideshowSource: TVPhotoSource? = nil
    var nextCursor: String? = nil
}

struct TVViewer: View {
    @Environment(TVModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @AppStorage("tvSlideSeconds") private var interval = 5
    let playback: TVPlayback
    @State private var photos: [LibraryPhoto]
    @State private var index: Int
    @State private var playing: Bool
    @State private var cursor: String?
    @State private var loading = false
    @State private var error: String?

    init(playback: TVPlayback) {
        self.playback = playback
        _photos = State(initialValue: playback.photos)
        _index = State(initialValue: playback.index)
        _playing = State(initialValue: playback.autoplay)
        _cursor = State(initialValue: playback.nextCursor)
    }

    var body: some View {
        let photo = photos[index]
        ZStack(alignment: .bottom) {
            Color.black.ignoresSafeArea()
            if photo.isVideo {
                TVVideo(photo: photo).id(photo.id)
            } else {
                TVImage(id: photo.id, width: 2048, fill: false)
                    .ignoresSafeArea()
                VStack(alignment: .leading, spacing: 16) {
                    if let error { Text(error).font(.system(size: 25)) }
                    HStack(spacing: 25) {
                        Text(photo.accessibleTitle).font(.system(size: 29, weight: .semibold)).lineLimit(1)
                        Spacer()
                        TVButton(action: { move(-1) }) { TVPill(title: "Previous", icon: "backward.end.fill") }
                            .disabled(index == 0)
                        TVButton(action: { playing.toggle() }) {
                            TVPill(title: playing ? "Pause" : "Play", icon: playing ? "pause.fill" : "play.fill")
                        }
                        .disabled(photos.count < 2 && cursor == nil)
                        TVButton(action: { move(1) }) { TVPill(title: "Next", icon: "forward.end.fill") }
                            .disabled(index + 1 >= photos.count && cursor == nil)
                        TVButton(action: { dismiss() }) { TVPill(title: "Close", icon: "xmark") }
                    }
                }
                .padding(28)
                .foregroundStyle(.white)
                .background(.black.opacity(0.78), in: .rect(cornerRadius: 16))
                .padding(16)
            }
        }
        .environment(\.tvColors, TVColors(isDark: true))
        .onExitCommand { dismiss() }
        .task(id: SlideState(index: index, playing: playing)) {
            guard playing, !photo.isVideo else { return }
            do {
                try await Task.sleep(for: .seconds(interval))
                try Task.checkCancellation()
                await advance()
            } catch {}
        }
    }

    private func move(_ step: Int) {
        playing = false
        if step < 0 { index = max(index - 1, 0) }
        else { Task { await advance() } }
    }

    private func advance() async {
        guard !loading else { return }
        if index + 1 == photos.count, let cursor, let source = playback.slideshowSource {
            loading = true
            defer { loading = false }
            do {
                let page = try await source.page(using: model, cursor: cursor, mediaOverride: .photo)
                try Task.checkCancellation()
                let existing = Set(photos.map(\.id))
                photos += page.photos.filter { !existing.contains($0.id) }
                self.cursor = page.next_cursor == cursor ? nil : page.next_cursor
                error = nil
            } catch {
                if !Task.isCancelled { self.error = "Couldn’t load more photos. Press Next to retry."; playing = false }
                return
            }
        }
        guard index + 1 < photos.count else { playing = false; return }
        index += 1
        if photos[index].isVideo { playing = false }
    }

    private struct SlideState: Equatable {
        let index: Int
        let playing: Bool
    }
}

private struct TVVideo: View {
    @Environment(TVModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let photo: LibraryPhoto
    @State private var player: AVPlayer?
    @State private var failed = false

    var body: some View {
        if let player {
            TVNativePlayer(player: player)
                .ignoresSafeArea()
                .onReceive(NotificationCenter.default.publisher(for: .AVPlayerItemFailedToPlayToEndTime)) { event in
                    guard event.object as? AVPlayerItem === player.currentItem else { return }
                    self.player = nil
                    failed = true
                }
                .onDisappear { player.pause() }
        } else {
            VStack(spacing: 26) {
                TVStatus(message: failed ? "This video couldn’t be played from your server." : "Loading video…",
                         loading: !failed)
                TVButton(action: { dismiss() }) { TVPill(title: "Close") }
            }
        }
        Color.clear.frame(width: 0, height: 0)
            .task { await load() }
    }

    private func load() async {
        player?.pause()
        player = nil
        let asset = AVURLAsset(url: model.client.videoURL(photo.id))
        if (try? await asset.load(.isPlayable)) == true, !Task.isCancelled {
            let ready = AVPlayer(playerItem: AVPlayerItem(asset: asset))
            player = ready
            ready.play()
        } else if !Task.isCancelled {
            failed = true
        }
    }
}

private struct TVNativePlayer: UIViewControllerRepresentable {
    let player: AVPlayer

    func makeUIViewController(context: Context) -> AVPlayerViewController {
        let controller = AVPlayerViewController()
        controller.player = player
        return controller
    }

    func updateUIViewController(_ controller: AVPlayerViewController, context: Context) {
        controller.player = player
    }
}
