import ImageIO
import SwiftUI

/// Display and speculative loads share memory caches and deduplicate requests.
@MainActor
final class PhotoImageDelivery {
    static let shared = PhotoImageDelivery()
    private let responseCache = URLCache(memoryCapacity: 12 * 1024 * 1024, diskCapacity: 0, directory: nil)
    private lazy var session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = responseCache
        return URLSession(configuration: configuration)
    }()
    private let thumbnails = NSCache<NSString, UIImage>()
    private let thumbnailData = NSCache<NSString, NSData>()
    private var purgeAfter = ContinuousClock.now + .seconds(30 * 60)

    private enum RequestKey: Hashable {
        case thumbnail(String, URL)
        case image(URL)
    }
    private var inFlight: [RequestKey: Task<UIImage?, Never>] = [:]
    private var generation = UUID()
    private var speculativeActive = 0
    private var speculativeWaiting = 0

    init() {
        thumbnails.totalCostLimit = 64 * 1024 * 1024
        // Retain compressed bytes for more of the scroll history, including
        // thumbnails delivered by short-lived signed URLs.
        thumbnailData.totalCostLimit = 32 * 1024 * 1024
    }

    func clear() {
        generation = UUID()
        for task in inFlight.values { task.cancel() }
        inFlight.removeAll()
        purgeCaches()
    }

    private func purgeCaches() {
        purgeAfter = .now + .seconds(30 * 60)
        thumbnails.removeAllObjects()
        thumbnailData.removeAllObjects()
        responseCache.removeAllCachedResponses()
    }

    func thumbnailKey(for photoID: String) -> String {
        "\(APIClient.publicBaseURL):\(APIClient.publicSessionToken ?? ""):\(photoID)"
    }

    func thumbnail(for photoID: String) -> UIImage? {
        thumbnail(forKey: thumbnailKey(for: photoID))
    }

    func thumbnail(forKey key: String) -> UIImage? {
        if ContinuousClock.now >= purgeAfter { purgeCaches() }
        return thumbnails.object(forKey: key as NSString)
    }

    func image(_ url: URL, speculative: Bool = false, thumbnailKey: String? = nil) async -> UIImage? {
        let key = thumbnailKey.map { RequestKey.thumbnail($0, url) } ?? .image(url)
        let generation = self.generation
        if let thumbnailKey, let image = thumbnail(forKey: thumbnailKey) { return image }
        if let task = inFlight[key] { return await task.value }
        if speculative {
            guard !ProcessInfo.processInfo.isLowPowerModeEnabled, speculativeWaiting < 32 else { return nil }
            speculativeWaiting += 1
            while speculativeActive >= 3 && !Task.isCancelled && generation == self.generation {
                try? await Task.sleep(for: .milliseconds(100))
            }
            speculativeWaiting -= 1
            guard !Task.isCancelled, generation == self.generation else { return nil }
            if let thumbnailKey, let image = thumbnail(forKey: thumbnailKey) { return image }
            if let task = inFlight[key] { return await task.value }
        }

        if speculative { speculativeActive += 1 }
        let task = Task<UIImage?, Never> {
            defer {
                if speculative { speculativeActive -= 1 }
                if generation == self.generation { inFlight[key] = nil }
            }
            let cachedData = thumbnailKey.flatMap { thumbnailData.object(forKey: $0 as NSString) }
            let data: Data
            if let cachedData {
                data = cachedData as Data
            } else {
                var request = URLRequest(url: url)
                request.allowsConstrainedNetworkAccess = !speculative
                request.allowsExpensiveNetworkAccess = !speculative
                request.timeoutInterval = 30
                guard let (bytes, response) = try? await session.data(for: request),
                      let response = response as? HTTPURLResponse, response.statusCode == 200
                else { return nil }
                data = bytes
            }
            guard !Task.isCancelled else { return nil }
            guard let thumbnailKey else { return UIImage(data: data) }

            let decoded = await Task.detached(priority: speculative ? .utility : .userInitiated) {
                Self.decodeThumbnail(data)
            }.value
            guard !Task.isCancelled, generation == self.generation, let decoded else { return nil }
            if let image = thumbnail(forKey: thumbnailKey) { return image }
            let cacheKey = thumbnailKey as NSString
            if cachedData == nil, data.count <= 2 * 1024 * 1024 {
                thumbnailData.setObject(data as NSData, forKey: cacheKey, cost: data.count)
            }
            let image = UIImage(cgImage: decoded)
            thumbnails.setObject(image, forKey: cacheKey, cost: decoded.bytesPerRow * decoded.height)
            return image
        }
        inFlight[key] = task
        return await task.value
    }

    private nonisolated static func decodeThumbnail(_ data: Data) -> CGImage? {
        let sourceOptions: [CFString: Any] = [kCGImageSourceShouldCache: false]
        guard let source = CGImageSourceCreateWithData(data as CFData, sourceOptions as CFDictionary) else {
            return nil
        }
        let thumbnailOptions: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: 960,
            kCGImageSourceShouldCacheImmediately: true
        ]
        return CGImageSourceCreateThumbnailAtIndex(source, 0, thumbnailOptions as CFDictionary)
    }
}

/// Geometry keeps lazy/sized requests consistent across mosaic, grid and viewer.
struct KindredThumbnail: View {
    let photo: LibraryPhoto
    var variant: APIClient.MediaVariant = .thumb
    var cornerRadius: CGFloat = 0
    var contentMode: ContentMode = .fill
    var placeholder: Color = KindredTheme.tile
    var onAspectRatio: ((CGFloat) -> Void)? = nil
    @Environment(\.displayScale) private var displayScale
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var loaded: UIImage?
    @State private var loadedIdentity: String?
    @State private var visibility = Visibility.offscreen

    private enum Visibility: Equatable, Sendable {
        case offscreen, nearby, visible
    }

    private struct LoadRequest: Equatable {
        let identity: String?
        let publishedURL: URL?
        let visibility: Visibility
    }

    var body: some View {
        let screen = UIScreen.main.bounds
        let visibility = visibility
        GeometryReader { geo in
            let delivery = PhotoImageDelivery.shared
            let cacheKey = delivery.thumbnailKey(for: photo.photo_id)
            let thumb = delivery.thumbnail(forKey: cacheKey)
            let aspect = thumb.map { $0.size.width / max(1, $0.size.height) }
            let fittedWidth = variant == .preview && aspect != nil
                ? min(geo.size.width, geo.size.height * aspect!) : geo.size.width
            let pixels = min(variant == .thumb ? 960 : 2560, fittedWidth * displayScale)
            let apiURL = photo.isVideo
                ? APIClient.mediaURL(photoID: photo.photo_id, variant: variant)
                : APIClient.optimizedImageURL(photoID: photo.photo_id, pixels: pixels)
            let publishedURL = variant == .thumb ? photo.thumbnail_url.flatMap { URL(string: $0) } : nil
            let url = publishedURL ?? apiURL
            let thumbnailKey = variant == .thumb ? cacheKey : nil
            let demoURL = DemoDataProvider.isDemoURL(photo.thumb_url) ? photo.thumb_url : nil
            let identity = demoURL ?? thumbnailKey ?? url?.absoluteString
            ZStack {
                placeholder
                if let demoURL {
                    DemoThumbnailView(urlString: demoURL, cornerRadius: cornerRadius, contentMode: contentMode)
                } else if let image = (loadedIdentity == identity ? loaded : nil) ?? thumb {
                    Image(uiImage: image).resizable().aspectRatio(contentMode: contentMode)
                        .clipShape(.rect(cornerRadius: cornerRadius))
                        .frame(width: geo.size.width, height: geo.size.height)
                }
            }
            .frame(width: geo.size.width, height: geo.size.height)
            .task(id: LoadRequest(identity: identity, publishedURL: publishedURL, visibility: visibility)) {
                guard !Task.isCancelled else { return }
                guard visibility != .offscreen else {
                    if variant == .thumb {
                        loaded = nil
                        loadedIdentity = nil
                    }
                    return
                }
                if let demoURL {
                    if let onAspectRatio, let file = DemoThumbnailView.fileURL(for: demoURL),
                       let source = CGImageSourceCreateWithURL(file as CFURL, nil),
                       let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
                       let width = properties[kCGImagePropertyPixelWidth] as? CGFloat,
                       let height = properties[kCGImagePropertyPixelHeight] as? CGFloat, height > 0 {
                        let orientation = properties[kCGImagePropertyOrientation] as? Int ?? 1
                        onAspectRatio((5...8).contains(orientation) && width > 0 ? height / width : width / height)
                    }
                    return
                }
                guard let url, loadedIdentity != identity else { return }
                if let thumbnailKey, let image = delivery.thumbnail(forKey: thumbnailKey) {
                    loaded = image
                    loadedIdentity = identity
                    if image.size.height > 0 { onAspectRatio?(image.size.width / image.size.height) }
                    return
                }
                let visible = visibility == .visible
                var image = await delivery.image(url, speculative: !visible, thumbnailKey: thumbnailKey)
                if image == nil, publishedURL != nil, visible, !Task.isCancelled,
                   let apiURL, apiURL != url {
                    image = await delivery.image(apiURL, thumbnailKey: thumbnailKey)
                }
                if image == nil, visible, !photo.isVideo, !Task.isCancelled,
                   let fallback = APIClient.mediaURL(photoID: photo.photo_id) {
                    image = await delivery.image(fallback, thumbnailKey: thumbnailKey)
                }
                guard !Task.isCancelled, let image else { return }
                withAnimation(reduceMotion ? nil : KindredTheme.ease(0.2)) {
                    loaded = image
                    loadedIdentity = identity
                }
                if image.size.height > 0 { onAspectRatio?(image.size.width / image.size.height) }
            }
        }
        .onGeometryChange(for: Visibility.self) { geo in
            let frame = geo.frame(in: .global)
            if frame.intersects(screen) { return .visible }
            if frame.intersects(screen.insetBy(dx: 0, dy: -screen.height * 1.5)) { return .nearby }
            return .offscreen
        } action: { visibility in
            self.visibility = visibility
        }
        .if(contentMode == .fill) { $0.clipped() }
        .contentShape(Rectangle())
        .accessibilityLabel(Text(Self.accessibilityText(for: photo)))
    }

    static func accessibilityText(for photo: LibraryPhoto) -> String {
        let kind = photo.isVideo ? "Video" : "Photo"
        let title = photo.photo_title.flatMap { $0.isEmpty ? nil : $0 }
        let date = photo.takenAt.map { KindredThumbnail.dateFormatter.string(from: $0) }
        return [kind, title, date].compactMap { $0 }.joined(separator: ", ")
    }

    private static let dateFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.dateStyle = .long
        formatter.timeStyle = .none
        return formatter
    }()
}

// MARK: - Tile

/// One cell of a mosaic: the image, a duration pill for video, the selection
/// treatment, and an optional match badge.
struct PhotoTile: View {
    let photo: LibraryPhoto
    var isSelected: Bool = false
    var isSelecting: Bool = false
    var matchPercent: Int? = nil
    var cornerRadius: CGFloat = KindredTheme.radiusTile
    var onAspectRatio: ((CGFloat) -> Void)? = nil

    var body: some View {
        KindredThumbnail(photo: photo, cornerRadius: cornerRadius, onAspectRatio: onAspectRatio)
            // Selected photo: .78 opacity behind a 3px inset terracotta outline.
            .opacity(isSelected ? 0.78 : 1)
            .overlay(alignment: .bottomLeading) {
                if let duration = photo.durationLabel {
                    KindredPhotoBadge(text: duration, systemImage: "play.fill")
                        .padding(5)
                }
            }
            .overlay(alignment: .topLeading) {
                if let matchPercent {
                    KindredPhotoBadge(text: "\(matchPercent)%")
                        .padding(5)
                }
            }
            .overlay(alignment: .topTrailing) {
                if isSelecting && isSelected {
                    Image(systemName: "checkmark")
                        .font(.system(size: 11, weight: .heavy))
                        .foregroundStyle(KindredTheme.onAccent)
                        .frame(width: 20, height: 20)
                        .background(KindredTheme.accent, in: Circle())
                        .padding(6)
                }
            }
            .overlay {
                if isSelected {
                    Rectangle()
                        .strokeBorder(KindredTheme.accent, lineWidth: 3)
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: cornerRadius))
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(isSelected ? [.isButton, .isSelected] : .isButton)
            .accessibilityValue(isSelecting ? (isSelected ? "Selected" : "Not selected") : "")
    }
}

// MARK: - Square tile

/// A tile forced to 1:1 inside a flexible grid cell.
///
/// `aspectRatio` on the thumbnail itself is unreliable while the image is
/// still loading and the view has no intrinsic size, so the ratio is held by
/// a clear spacer and the tile is drawn over it.
struct SquarePhotoTile: View {
    let photo: LibraryPhoto
    var isSelected: Bool = false
    var isSelecting: Bool = false
    var matchPercent: Int? = nil
    var cornerRadius: CGFloat = KindredTheme.radiusTile

    var body: some View {
        Color.clear
            .aspectRatio(1, contentMode: .fit)
            .overlay {
                PhotoTile(
                    photo: photo,
                    isSelected: isSelected,
                    isSelecting: isSelecting,
                    matchPercent: matchPercent,
                    cornerRadius: cornerRadius
                )
            }
            .clipped()
    }
}
