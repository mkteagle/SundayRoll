import SwiftUI

// MARK: - Section Label

struct KindredSectionLabel: View {
    let text: String
    var color: Color = KindredTheme.inkSecondary

    var body: some View {
        Text(text)
            .font(.kindredLabel)
            .foregroundStyle(color)
            .accessibilityAddTraits(.isHeader)
    }
}

// MARK: - Buttons

enum KindredButtonStyle {
    /// Yellow fill with ink text.
    case primary
    /// Solid ink-on-fill. Used where a second solid is unavoidable.
    case dark
    /// Transparent with a hairline border.
    case ghost
    /// Destructive: danger fill + border + text.
    case danger
    case forest
}

struct KindredButton: View {
    let title: String
    var icon: String? = nil
    var style: KindredButtonStyle = .primary
    var isSmall: Bool = false
    var isFullWidth: Bool = false
    var isLoading: Bool = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 8) {
                if isLoading {
                    ProgressView()
                        .tint(foregroundColor)
                        .scaleEffect(0.8)
                }
                if let icon {
                    Image(systemName: icon)
                        .font(.system(size: isSmall ? 12 : 14, weight: .semibold))
                }
                Text(title)
                    .font(isSmall ? .kindredButtonSM : .kindredButton)
            }
            .foregroundStyle(foregroundColor)
            .frame(maxWidth: isFullWidth ? .infinity : nil)
            .frame(minHeight: isSmall ? 34 : 46)
            .padding(.horizontal, isSmall ? 13 : 18)
            .background(backgroundColor)
            .clipShape(RoundedRectangle(cornerRadius: KindredTheme.radiusSM))
            .overlay(
                RoundedRectangle(cornerRadius: KindredTheme.radiusSM)
                    .stroke(borderColor, lineWidth: needsBorder ? 1 : 0)
            )
        }
        .disabled(isLoading)
        .accessibilityLabel(title)
    }

    private var backgroundColor: Color {
        switch style {
        case .primary: return KindredTheme.highlight
        case .dark: return KindredTheme.fillStrongest
        case .ghost: return .clear
        case .danger: return KindredTheme.dangerFill
        case .forest: return KindredTheme.forestGreen
        }
    }

    private var foregroundColor: Color {
        switch style {
        case .primary: return KindredTheme.onHighlight
        case .dark, .ghost: return KindredTheme.ink
        case .forest: return KindredTheme.onSuccess
        case .danger: return KindredTheme.dangerText
        }
    }

    private var borderColor: Color {
        switch style {
        case .ghost: return KindredTheme.hairlineStrong
        case .danger: return KindredTheme.dangerBorder
        default: return .clear
        }
    }

    private var needsBorder: Bool {
        style == .ghost || style == .danger
    }
}

// MARK: - Avatar

struct KindredAvatar: View {
    let url: String?
    var size: CGFloat = 64
    var borderWidth: CGFloat = 0

    var body: some View {
        Group {
            if let urlStr = url, DemoDataProvider.isDemoURL(urlStr) {
                DemoThumbnailView(urlString: urlStr, cornerRadius: 0)
            } else if let urlStr = url, let url = URL(string: urlStr) {
                AsyncImage(url: url) { phase in
                    switch phase {
                    case .success(let image):
                        image.resizable().scaledToFill()
                    default:
                        placeholderCircle
                    }
                }
            } else {
                placeholderCircle
            }
        }
        .frame(width: size, height: size)
        .clipShape(Circle())
        .overlay(
            Circle().stroke(KindredTheme.hairlineStrong, lineWidth: borderWidth)
        )
    }

    private var placeholderCircle: some View {
        KindredTheme.avatarGradient
            .overlay {
                Image(systemName: "person.fill")
                    .font(.system(size: size * 0.35))
                    .foregroundStyle(KindredTheme.ink.opacity(0.75))
            }
    }
}

/// Initials avatar — forest → terracotta gradient, per the Settings profile card.
struct KindredInitialsAvatar: View {
    let initials: String
    var size: CGFloat = 44

    var body: some View {
        ZStack {
            KindredTheme.avatarGradient
            Text(initials)
                .font(.display(size * 0.4, weight: .semibold, relativeTo: .headline))
                .foregroundStyle(KindredTheme.ink)
        }
        .frame(width: size, height: size)
        .clipShape(Circle())
        .accessibilityHidden(true)
    }
}

// MARK: - Chip Filter

/// Horizontal capsule chip. Active is a terracotta fill with on-accent ink;
/// inactive is a hairline outline over the ground.
struct KindredChip: View {
    let label: String
    var count: Int? = nil
    var isActive: Bool = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                Text(label)
                    .font(.body(12, weight: isActive ? .bold : .semibold, relativeTo: .footnote))
                if let count {
                    Text("\(count)")
                        .font(.mono(10))
                        .foregroundStyle(isActive ? KindredTheme.onAccent.opacity(0.7) : KindredTheme.inkMeta)
                }
            }
            .lineLimit(1)
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
            .foregroundStyle(isActive ? KindredTheme.onAccent : KindredTheme.inkSecondary)
            .background(isActive ? KindredTheme.accent : Color.clear)
            .clipShape(Capsule())
            .overlay(
                Capsule().stroke(
                    isActive ? Color.clear : Color(hex: 0xF1F1EC, alpha: 0.14),
                    lineWidth: 1
                )
            )
        }
        .buttonStyle(.plain)
        .accessibilityLabel(count.map { "\(label), \($0)" } ?? label)
        .accessibilityAddTraits(isActive ? [.isButton, .isSelected] : .isButton)
    }
}

/// A scrolling row of chips with the screen gutter applied to its content.
struct KindredChipRow<Item: Hashable>: View {
    let items: [Item]
    let label: (Item) -> String
    var count: (Item) -> Int? = { _ in nil }
    @Binding var selection: Item

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 7) {
                ForEach(items, id: \.self) { item in
                    KindredChip(
                        label: label(item),
                        count: count(item),
                        isActive: item == selection
                    ) {
                        withAnimation(KindredTheme.ease(0.2)) { selection = item }
                    }
                }
            }
            .padding(.horizontal, KindredTheme.gutter)
        }
        .scrollClipDisabled()
    }
}

// MARK: - Tablet layout

enum KindredTabletLayout {
    static let canvasWidth: CGFloat = 1160
    static let gutter: CGFloat = 32

    static func isExpanded(_ sizeClass: UserInterfaceSizeClass?) -> Bool {
        UIDevice.current.userInterfaceIdiom == .pad && sizeClass == .regular
    }

    static func galleryColumns(in width: CGFloat, spacing: CGFloat) -> Int {
        let count = Int((max(width, 0) + spacing) / (166 + spacing))
        return min(6, max(2, count))
    }
}

// MARK: - Primary navigation

private struct KindredSidebarVisibleKey: EnvironmentKey {
    static let defaultValue = false
}

extension EnvironmentValues {
    var kindredSidebarVisible: Bool {
        get { self[KindredSidebarVisibleKey.self] }
        set { self[KindredSidebarVisibleKey.self] = newValue }
    }
}

struct KindredTabBar: View {
    @Binding var selectedTab: Int
    var sidebar = false
    @Environment(\.horizontalSizeClass) private var widthClass

    private var expanded: Bool { KindredTabletLayout.isExpanded(widthClass) }

    private let tabs: [(id: Int, label: String, icon: String)] = [
        (0, "Home", "house"),
        (1, "Library", "square.grid.2x2"),
        (2, "Search", "magnifyingglass"),
        (3, "Settings", "gearshape"),
    ]

    var body: some View {
        if sidebar {
            VStack(alignment: .leading, spacing: 8) {
                Image("SundayRollWordmark")
                    .resizable()
                    .scaledToFit()
                    .frame(width: 154, height: 34, alignment: .leading)
                    .accessibilityLabel("Sunday Roll")
                    .padding(.bottom, 18)
                tabButtons
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 18)
            .padding(.top, 18)
            .frame(width: 205)
            .background(KindredTheme.fillStrong.opacity(0.54).ignoresSafeArea())
            .overlay(alignment: .trailing) {
                Rectangle().fill(KindredTheme.hairline).frame(width: 1).ignoresSafeArea()
            }
        } else {
            HStack(spacing: 0) {
                tabButtons
            }
            .padding(.horizontal, 14)
            .frame(maxWidth: expanded ? 680 : 560)
            .frame(maxWidth: .infinity)
            .padding(.top, expanded ? 5 : 10)
            .background(
                Rectangle()
                    .fill(.ultraThinMaterial)
                    .overlay(KindredTheme.chrome)
                    .overlay(alignment: .top) {
                        Rectangle().fill(KindredTheme.hairline).frame(height: 1)
                    }
                    .ignoresSafeArea(.all, edges: .bottom)
            )
        }
    }

    private var tabButtons: some View {
        ForEach(tabs, id: \.id) { tab in
            let isActive = selectedTab == tab.id
            Button {
                withAnimation(KindredTheme.ease(0.16)) { selectedTab = tab.id }
            } label: {
                Group {
                    if expanded {
                        Label(tab.label, systemImage: tab.icon)
                            .font(.body(15, weight: isActive ? .bold : .semibold, relativeTo: .body))
                            .lineLimit(1)
                            .minimumScaleFactor(0.8)
                    } else {
                        VStack(spacing: 3) {
                            Image(systemName: tab.icon)
                                .font(.system(size: 22, weight: isActive ? .semibold : .medium))
                                .frame(height: 24)
                            Text(tab.label)
                                .font(.body(10, weight: isActive ? .bold : .medium, relativeTo: .caption2))
                        }
                    }
                }
                .foregroundStyle(isActive ? KindredTheme.onHighlight : KindredTheme.inkMeta)
                .padding(.vertical, 6)
                .padding(.horizontal, 14)
                .frame(maxWidth: sidebar ? .infinity : nil, alignment: .leading)
                .frame(minHeight: sidebar ? 44 : nil)
                .background(
                    isActive ? KindredTheme.highlight : Color.clear,
                    in: RoundedRectangle(cornerRadius: sidebar ? 10 : KindredTheme.radiusPill)
                )
                .frame(maxWidth: .infinity, minHeight: 48)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(tab.label)
            .accessibilityAddTraits(isActive ? [.isButton, .isSelected] : .isButton)
        }
    }
}

// MARK: - App Bar (top bar for Home)

/// The Kindred wordmark and a screen-level action.
struct KindredAppBar: View {
    var unreadCount: Int = 0
    var actionIcon = "bell"
    var actionLabel: String? = nil
    var horizontalInset: CGFloat = KindredTheme.gutter
    var onAction: (() -> Void)? = nil
    @Environment(\.kindredSidebarVisible) private var sidebarVisible

    var body: some View {
        if !sidebarVisible || onAction != nil {
            bar
        }
    }

    private var bar: some View {
        HStack(spacing: 9) {
            if !sidebarVisible {
                Image("SundayRollWordmark")
                    .resizable()
                    .scaledToFit()
                    .frame(width: 140, height: 30, alignment: .leading)
                    .accessibilityLabel("Sunday Roll")
                    .accessibilityAddTraits(.isHeader)
            }

            Spacer()

            if let onAction {
                Button(action: onAction) {
                    ZStack(alignment: .topTrailing) {
                        Circle()
                            .stroke(KindredTheme.hairlineStrong, lineWidth: 1)
                            .frame(width: 34, height: 34)
                            .overlay {
                                Image(systemName: actionIcon)
                                    .font(.system(size: 16, weight: .medium))
                                    .foregroundStyle(KindredTheme.inkSecondary)
                            }

                        if unreadCount > 0 {
                            Text(unreadCount > 9 ? "9+" : "\(unreadCount)")
                                .font(.mono(8, weight: .semibold))
                                .foregroundStyle(KindredTheme.onAccent)
                                .frame(minWidth: 16, minHeight: 16)
                                .background(KindredTheme.accent, in: Capsule())
                                .offset(x: 4, y: -4)
                        }
                    }
                    .frame(minWidth: 44, minHeight: 44)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(
                    actionLabel ?? (unreadCount > 0 ? "Notifications, \(unreadCount) unread" : "Notifications")
                )
            }
        }
        .padding(.horizontal, horizontalInset)
        .frame(minHeight: 44)
    }
}

// MARK: - Page Header

struct KindredPageHeader: View {
    let title: String
    var subtitle: String? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title)
                .font(.kindredH1)
                .foregroundStyle(KindredTheme.ink)
                .accessibilityAddTraits(.isHeader)
            if let subtitle {
                Text(subtitle)
                    .font(.kindredCaption)
                    .foregroundStyle(KindredTheme.inkSecondary)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, KindredTheme.gutter)
        .padding(.top, 8)
        .padding(.bottom, 12)
    }
}

// MARK: - Day header

/// "Sat 14 June · Campfire at the lake · Select".
/// The place label is only ever a member-named event or a reverse-geocoded
/// EXIF place — never invented, per the handoff's known gaps.
struct KindredDayHeader: View {
    let title: String
    var place: String?
    var trailing: String?
    var trailingAction: (() -> Void)?

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(title)
                .font(.kindredDayTitle)
                .foregroundStyle(KindredTheme.ink)
                .accessibilityAddTraits(.isHeader)
            if let place, !place.isEmpty {
                Text(place)
                    .font(.kindredMeta)
                    .foregroundStyle(KindredTheme.inkMeta)
                    .lineLimit(1)
            }
            Spacer(minLength: 8)
            if let trailing, let trailingAction {
                Button(trailing, action: trailingAction)
                    .font(.kindredMeta)
                    .foregroundStyle(KindredTheme.accent)
            }
        }
        .padding(.horizontal, KindredTheme.gutter)
        .padding(.bottom, 8)
    }
}

// MARK: - Skeleton Card

struct SkeletonCard: View {
    @State private var shimmer = false

    var body: some View {
        RoundedRectangle(cornerRadius: KindredTheme.cardRadius)
            .fill(KindredTheme.tile)
            .overlay {
                RoundedRectangle(cornerRadius: KindredTheme.cardRadius)
                    .fill(
                        LinearGradient(
                            colors: [
                                KindredTheme.tile,
                                KindredTheme.fillStrong,
                                KindredTheme.tile,
                            ],
                            startPoint: .leading,
                            endPoint: .trailing
                        )
                    )
                    .offset(x: shimmer ? 250 : -250)
                    .animation(
                        .easeInOut(duration: 1.4).repeatForever(autoreverses: false),
                        value: shimmer
                    )
            }
            .clipped()
            .onAppear { shimmer = true }
            .accessibilityHidden(true)
    }
}

// MARK: - Stat Card

struct KindredStatCard: View {
    let value: String
    let label: String
    var isLoading = false

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(isLoading ? "00" : value)
                .font(.display(22, weight: .semibold, relativeTo: .title2))
                .foregroundStyle(KindredTheme.ink)
                .redacted(reason: isLoading ? .placeholder : [])
            Text(label)
                .font(.kindredMeta)
                .foregroundStyle(KindredTheme.inkMeta)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 14)
        .padding(.vertical, 13)
        .kindredCardStyle()
        .accessibilityElement(children: .combine)
        .accessibilityLabel(isLoading ? "\(label), loading" : "\(value) \(label)")
    }
}

// MARK: - Toggle

struct KindredToggle: View {
    @Binding var isOn: Bool
    var label: String = ""

    var body: some View {
        Toggle(label, isOn: $isOn)
            .tint(KindredTheme.accent)
            .labelsHidden()
    }
}

// MARK: - Settings Row

struct KindredSettingsRow<Trailing: View>: View {
    let title: String
    var subtitle: String? = nil
    @ViewBuilder var trailing: () -> Trailing

    var body: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.kindredLabel)
                    .foregroundStyle(KindredTheme.ink)
                if let subtitle {
                    Text(subtitle)
                        .font(.kindredMeta)
                        .foregroundStyle(KindredTheme.inkMeta)
                }
            }
            Spacer()
            trailing()
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .contentShape(Rectangle())
    }
}

// MARK: - On-photo badges

/// `rgba(12,14,12,.76)` pill, mono 9–10pt — cover badges and on-photo chips.
struct KindredPhotoBadge: View {
    let text: String
    var systemImage: String? = nil

    var body: some View {
        HStack(spacing: 4) {
            if let systemImage {
                Image(systemName: systemImage)
                    .font(.system(size: 7, weight: .bold))
            }
            Text(text)
                .font(.kindredMicro)
        }
        .foregroundStyle(KindredTheme.onPhotoInk)
        .padding(.horizontal, 6)
        .padding(.vertical, 3)
        .background(KindredTheme.onPhotoChip, in: Capsule())
    }
}

struct PhotoCountBadge: View {
    let count: Int

    var body: some View {
        KindredPhotoBadge(text: "\(count) photos")
    }
}

// MARK: - Face circle

/// A 1:1 circular face that fills whatever width the grid gives it.
/// `KindredAvatar` takes a fixed point size; the People grid is fluid.
struct FaceCircle: View {
    let url: String?

    var body: some View {
        Color.clear
            .aspectRatio(1, contentMode: .fit)
            .overlay {
                if let url, DemoDataProvider.isDemoURL(url) {
                    DemoThumbnailView(urlString: url, cornerRadius: 0)
                } else if let url, let parsed = URL(string: url) {
                    AsyncImage(url: parsed) { phase in
                        switch phase {
                        case .success(let image): image.resizable().scaledToFill()
                        default: KindredTheme.avatarGradient
                        }
                    }
                } else {
                    KindredTheme.avatarGradient
                }
            }
            .clipShape(Circle())
            .accessibilityHidden(true)
    }
}

// MARK: - Conditional View Modifier

extension View {
    @ViewBuilder
    func `if`<Content: View>(_ condition: Bool, transform: (Self) -> Content) -> some View {
        if condition {
            transform(self)
        } else {
            self
        }
    }
}
