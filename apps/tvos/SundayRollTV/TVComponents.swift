import CoreImage.CIFilterBuiltins
import SwiftUI
import UIKit

struct TVBrand: View {
    @Environment(\.tvColors) private var colors

    var body: some View {
        HStack(spacing: 14) {
            Image("BrandIcon").resizable().scaledToFit().frame(width: 48, height: 48)
                .clipShape(.rect(cornerRadius: 10))
            Image(colors.isDark ? "WordmarkDark" : "WordmarkLight")
                .resizable().scaledToFit().frame(width: 208)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Sunday Roll")
    }
}

struct TVButton<Label: View>: View {
    let action: () -> Void
    @ViewBuilder let label: () -> Label

    var body: some View {
        Button(action: action, label: label)
            .buttonStyle(TVRemoteButtonStyle())
    }
}

private struct TVRemoteButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        TVFocusLabel(configuration: configuration)
    }
}

private struct TVFocusLabel: View {
    @Environment(\.isFocused) private var focused
    @Environment(\.tvColors) private var colors
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.isEnabled) private var enabled
    let configuration: ButtonStyle.Configuration

    var body: some View {
        configuration.label
            .opacity(enabled ? 1 : 0.53)
            .contentShape(.rect)
            .overlay {
                if focused {
                    let shape = RoundedRectangle(cornerRadius: 12)
                    shape.strokeBorder(colors.focus, lineWidth: 4)
                        .overlay {
                            shape.inset(by: 4).strokeBorder(colors.background.opacity(0.85), lineWidth: 2)
                        }
                        .accessibilityHidden(true)
                }
            }
            .scaleEffect(focused && !reduceMotion ? (configuration.isPressed ? 1 : 1.025) : 1)
            .animation(reduceMotion ? nil : .easeOut(duration: 0.12), value: focused)
            .zIndex(focused ? 1 : 0)
    }
}

struct TVPill: View {
    @Environment(\.tvColors) private var colors
    var title: String
    var icon: String? = nil
    var selected = false

    var body: some View {
        HStack(spacing: 12) {
            if let icon { Image(systemName: icon).accessibilityHidden(true) }
            Text(title)
        }
        .font(.system(size: 28, weight: .semibold))
        .padding(.horizontal, 23)
        .frame(minHeight: 60)
        .foregroundStyle(selected ? colors.onAccent : colors.ink)
        .background(selected ? colors.accent : colors.surface, in: .rect(cornerRadius: 14))
    }
}

struct TVImage: View {
    @Environment(TVModel.self) private var model
    @Environment(\.tvColors) private var colors
    let id: String?
    var width = 640
    var fill = true
    var symbol = "photo"
    @State private var image: UIImage?

    var body: some View {
        GeometryReader { proxy in
            if let image {
                Image(uiImage: image)
                    .resizable()
                    .aspectRatio(contentMode: fill ? .fill : .fit)
                    .frame(width: proxy.size.width, height: proxy.size.height)
            } else {
                ZStack {
                    colors.surface
                    Image(systemName: symbol).font(.system(size: 48)).foregroundStyle(colors.secondary)
                }
            }
        }
        .clipped()
        .accessibilityHidden(true)
        .task(id: ImageRequest(id: id, width: width, accountKey: model.accountKey)) {
            image = nil
            guard let id, let fetched = try? await model.image(id, width: width), !Task.isCancelled else { return }
            image = fetched
        }
    }

    private struct ImageRequest: Equatable {
        let id: String?
        let width: Int
        let accountKey: String?
    }
}

struct TVPhotoTile: View {
    let photo: LibraryPhoto

    var body: some View {
        TVImage(id: photo.id, symbol: photo.isVideo ? "film" : "photo")
            .aspectRatio(16 / 9, contentMode: .fit)
            .overlay(alignment: .bottomTrailing) {
                if photo.isVideo {
                    Label(photo.durationLabel ?? "Video", systemImage: "play.fill")
                        .font(.system(size: 20, weight: .semibold))
                        .padding(9)
                        .foregroundStyle(.white)
                        .background(.black.opacity(0.82), in: .rect(cornerRadius: 8))
                        .padding(9)
                }
            }
            .clipShape(.rect(cornerRadius: 12))
    }
}

struct TVGrid: View {
    let photos: [LibraryPhoto]
    var columns = 5
    var selection: (Int) -> Void

    var body: some View {
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 22), count: columns), spacing: 22) {
            ForEach(Array(photos.enumerated()), id: \.element.id) { index, photo in
                TVButton(action: { selection(index) }) { TVPhotoTile(photo: photo) }
                    .accessibilityLabel(photo.accessibleTitle)
            }
        }
    }
}

struct TVPageTail<Cursor: Equatable>: View {
    let cursor: Cursor
    let load: (Cursor) async -> Void

    var body: some View {
        ProgressView()
            .accessibilityLabel("Loading more")
            .task(id: cursor) { await load(cursor) }
    }
}

struct TVStatus: View {
    @Environment(\.tvColors) private var colors
    var message: String
    var loading = false
    var retry: (() -> Void)? = nil

    var body: some View {
        VStack(spacing: 22) {
            if loading { ProgressView().tint(colors.ink) }
            Text(message).font(.system(size: 30)).foregroundStyle(colors.secondary)
            if let retry {
                TVButton(action: retry) { TVPill(title: "Try again", selected: true) }
            }
        }
        .frame(maxWidth: .infinity, minHeight: 220)
    }
}

extension Text {
    func tvTitle(_ size: CGFloat = 70) -> Text {
        font(.system(size: size, weight: .bold, design: .serif))
    }
}

struct TVQR: View {
    let url: URL

    var body: some View {
        if let code = Self.image(url) {
            Image(uiImage: code).resizable().interpolation(.none).scaledToFit()
                .padding(27).background(.white, in: .rect(cornerRadius: 20))
                .accessibilityLabel("QR code for Sunday Roll sign-in")
        }
    }

    private static func image(_ url: URL) -> UIImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(url.absoluteString.utf8)
        guard let output = filter.outputImage,
              let bitmap = CIContext().createCGImage(output, from: output.extent) else { return nil }
        return UIImage(cgImage: bitmap)
    }
}

extension LibraryPhoto {
    var accessibleTitle: String {
        if let title = photo_title, !title.isEmpty { return title }
        return isVideo ? "Video" : "Photo"
    }
}
