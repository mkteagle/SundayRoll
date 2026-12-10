import SwiftUI
import UIKit

enum TVTheme: String, CaseIterable {
    case system = "System"
    case light = "Light"
    case dark = "Dark"

    var preferredScheme: ColorScheme? {
        switch self {
        case .system: nil
        case .light: .light
        case .dark: .dark
        }
    }
}

struct TVPhotoColor {
    let red: Double
    let green: Double
    let blue: Double

    var color: Color { Color(red: red, green: green, blue: blue) }

    var luminance: Double {
        func linear(_ channel: Double) -> Double {
            channel <= 0.04045 ? channel / 12.92 : pow((channel + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue)
    }

    func blended(with other: Self, weight: Double) -> Self {
        Self(red: red + (other.red - red) * weight, green: green + (other.green - green) * weight,
             blue: blue + (other.blue - blue) * weight)
    }

    static let white = Self(red: 1, green: 1, blue: 1)
    static let black = Self(red: 0, green: 0, blue: 0)

    static func extract(from image: UIImage) -> Self? {
        guard let source = image.cgImage else { return nil }
        let width = 40, height = 24
        var pixels = [UInt8](repeating: 0, count: width * height * 4)
        let color = pixels.withUnsafeMutableBytes { bytes -> Self? in
            guard let context = CGContext(data: bytes.baseAddress, width: width, height: height, bitsPerComponent: 8,
                                          bytesPerRow: width * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                          bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
            else { return nil }
            context.draw(source, in: CGRect(x: 0, y: 0, width: width, height: height))
            var buckets: [Int: (score: Double, sum: Self, count: Double)] = [:]
            for index in stride(from: 0, to: bytes.count, by: 4) {
                guard bytes[index + 3] == 255 else { continue }
                let r = Double(bytes[index]) / 255, g = Double(bytes[index + 1]) / 255, b = Double(bytes[index + 2]) / 255
                let brightest = max(r, g, b), darkest = min(r, g, b)
                let saturation = brightest - darkest
                guard saturation > 0.10, brightest > 0.24, darkest < 0.80 else { continue }
                let bucket = (Int(bytes[index]) / 64 * 16) + (Int(bytes[index + 1]) / 64 * 4) + Int(bytes[index + 2]) / 64
                let previous = buckets[bucket] ?? (0, .black, 0)
                buckets[bucket] = (previous.score + saturation, .init(red: previous.sum.red + r,
                    green: previous.sum.green + g, blue: previous.sum.blue + b), previous.count + 1)
            }
            guard let cluster = buckets.values.max(by: { $0.score < $1.score }) else { return nil }
            return Self(red: cluster.sum.red / cluster.count, green: cluster.sum.green / cluster.count,
                        blue: cluster.sum.blue / cluster.count)
        }
        return color
    }
}

struct TVColors {
    var isDark: Bool
    var palette: TVPhotoColor?

    static let gold = TVPhotoColor(red: 248 / 255, green: 207 / 255, blue: 81 / 255)
    private static let paper = TVPhotoColor(red: 251 / 255, green: 245 / 255, blue: 231 / 255)
    private static let coal = TVPhotoColor(red: 22 / 255, green: 21 / 255, blue: 17 / 255)

    var background: Color {
        let base = isDark ? Self.coal : Self.paper
        return palette.map { base.blended(with: $0, weight: isDark ? 0.22 : 0.10).color } ?? base.color
    }

    var surface: Color { isDark ? .white.opacity(0.095) : .black.opacity(0.055) }
    var stroke: Color { isDark ? .white.opacity(0.20) : .black.opacity(0.18) }
    var ink: Color { isDark ? Self.paper.color : Self.coal.color }
    var secondary: Color { ink.opacity(isDark ? 0.80 : 0.75) }

    private var accentTone: TVPhotoColor {
        guard var accent = palette else { return Self.gold }
        // Keep dark button labels at WCAG AA contrast for any chosen photo.
        while accent.luminance < 0.36 { accent = accent.blended(with: .white, weight: 0.20) }
        return accent
    }

    var accent: Color { accentTone.color }
    var onAccent: Color { Self.coal.color }
    var focus: Color {
        if isDark { return accentTone.color }
        var outline = palette ?? Self.gold
        while outline.luminance > 0.21 { outline = outline.blended(with: .black, weight: 0.15) }
        return outline.color
    }
}

extension EnvironmentValues {
    @Entry var tvColors = TVColors(isDark: true)
}
