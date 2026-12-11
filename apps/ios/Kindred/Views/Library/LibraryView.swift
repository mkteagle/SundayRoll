import SwiftUI

/// The Library tab and its day-based photo selection.
struct LibraryView: View {

    enum Scope: String, CaseIterable, Identifiable {
        case all = "All"
        case people = "People"
        case events = "Events"
        case categories = "Categories"
        case animals = "Pets"
        case videos = "Videos"
        case professional = "Professional Photos"
        case vehicles = "Vehicles"
        case locations = "Locations"
        case scenes = "Landmarks"
        case objects = "Objects"

        var id: String { rawValue }

        static let primary: [Self] = [.all, .people, .events]
        static let tabletPrimary = primary + [.animals, .videos]

        var symbol: String? {
            switch self {
            case .all: nil
            case .people: "person"
            case .animals: "pawprint"
            case .events: "calendar"
            case .categories: "square.grid.2x2"
            case .videos: "play"
            case .professional: "camera"
            case .vehicles: "car"
            case .locations: "mappin"
            case .scenes: "mountain.2"
            case .objects: "cube"
            }
        }
    }

    @State private var scope: Scope = .all
    @State private var eventSection: Album.EventSection?
    @State private var gallery = GalleryViewModel()
    @State private var viewing: LibraryPhoto?
    @State private var showAlbumPicker = false
    @State private var showSelectionReview = false
    @State private var showUpload = false
    @State private var chrome = KindredChrome.shared
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass

    private var expanded: Bool { KindredTabletLayout.isExpanded(horizontalSizeClass) }
    private var canvasWidth: CGFloat { expanded ? 1440 : .infinity }
    private var gutter: CGFloat { expanded ? KindredTabletLayout.gutter : KindredTheme.gutter }
    private var tileGap: CGFloat { expanded ? 7 : 6 }
    private var primaryScopes: [Scope] { expanded ? Scope.tabletPrimary : Scope.primary }
    private var categoryActive: Bool { !primaryScopes.contains(scope) }

    var body: some View {
        NavigationStack {
            GeometryReader { geometry in
                let available = min(geometry.size.width, canvasWidth) - 2 * gutter
                let columns = expanded ? KindredTabletLayout.galleryColumns(in: available, spacing: tileGap) : 2
                Group {
                    switch scope {
                    case .all:
                        mosaicScreen(columns: columns, width: available)
                    case .people:
                        PeopleView { chipHeader }
                    case .animals:
                        LibraryCollectionsView(kind: .categories(.animals)) { chipHeader }
                    case .events:
                        if eventSection == .seasonal {
                            SeasonalCollectionsView { eventHeader }
                        } else if eventSection == .christmasCards {
                            SeasonalCollectionsView(cardsOnly: true) { eventHeader }
                                .id(Album.EventSection.christmasCards)
                        } else if let eventSection {
                            LibraryCollectionsView(kind: .events(eventSection)) { eventHeader }
                                .id(eventSection)
                        } else {
                            categoryBrowser(eventsOnly: true)
                        }
                    case .categories:
                        categoryBrowser(eventsOnly: false)
                    case .videos:
                        VideosView { chipHeader }
                    case .professional:
                        LibraryCollectionsView(kind: .professional) { chipHeader }
                    case .vehicles:
                        ClusterGridView(category: .vehicles) { chipHeader }
                    case .locations:
                        LibraryCollectionsView(kind: .locations) { chipHeader }
                    case .scenes:
                        LibraryCollectionsView(kind: .categories(.scenes)) { chipHeader }
                    case .objects:
                        LibraryCollectionsView(kind: .categories(.objects)) { chipHeader }
                    }
                }
                .frame(maxWidth: canvasWidth)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            .kindredPaperBackground()
            .safeAreaInset(edge: .top, spacing: 0) {
                if !gallery.isSelecting {
                    KindredAppBar(
                        actionIcon: "plus",
                        actionLabel: uploadAccessibilityLabel,
                        horizontalInset: gutter,
                        onAction: scope == .all ? nil : { showUpload = true }
                    )
                    .frame(maxWidth: canvasWidth)
                    .frame(maxWidth: .infinity)
                    .background(KindredTheme.bg)
                }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if gallery.isSelecting {
                    SelectionActionBar(
                        gutter: gutter, canvasWidth: canvasWidth,
                        isEmpty: gallery.selection.isEmpty,
                        onReview: { showSelectionReview = true },
                        onAlbum: { showAlbumPicker = true },
                        onFavorite: { Task { await gallery.favoriteSelection() } }
                    )
                }
            }
            .toolbar(.hidden, for: .navigationBar)
            .fullScreenCover(item: $viewing) { photo in
                if photo.isVideo {
                    VideoPlayerView(video: photo)
                } else {
                    PhotoViewerView(photos: gallery.photos, initial: photo)
                }
            }
            .sheet(isPresented: $showAlbumPicker) {
                AlbumPickerSheet(photoIDs: Array(gallery.selection)) { reference in
                    Task { await gallery.addSelection(toAlbum: reference) }
                }
            }
            .sheet(isPresented: $showSelectionReview) {
                SelectedMediaReview(photos: gallery.selectedPhotos)
            }
            .sheet(isPresented: $showUpload) {
                if SessionManager.shared.isReadOnlyReview {
                    ReviewPhotoImportView()
                } else {
                    UploadSheetView()
                }
            }
        }
        .onChange(of: gallery.isSelecting) { _, selecting in
            // The selection bar replaces the tab bar rather than stacking on it.
            chrome.hidesTabBar = selecting
        }
        .onDisappear { chrome.hidesTabBar = false }
        .task { await load() }
    }

    // MARK: - Mosaic

    private func mosaicScreen(columns: Int, width: CGFloat) -> some View {
        ScrollView(showsIndicators: false) {
            LazyVStack(alignment: .leading, spacing: 0) {
                if !gallery.isSelecting {
                    libraryHeader
                    chipHeader.padding(.bottom, expanded ? 14 : 20)
                }

                if gallery.isLoading {
                    mosaicSkeleton(columns: columns)
                } else if gallery.days.isEmpty {
                    if gallery.error != nil {
                        loadError
                    } else {
                        emptyState
                    }
                } else if expanded {
                    ForEach(journalSections) { section in
                        journalSection(section, columns: columns, width: width)
                    }
                } else {
                    ForEach(gallery.days) { day in
                        daySection(day, columns: columns)
                    }
                }

                if gallery.isLoadingMore {
                    ProgressView()
                        .tint(KindredTheme.accent)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 24)
                }

                Color.clear.frame(height: 28)
            }
        }
        .safeAreaInset(edge: .top, spacing: 0) {
            if gallery.isSelecting { selectionNavBar }
        }
        .refreshable {
            if !gallery.isSelecting { await load() }
        }
    }

    private var uploadAccessibilityLabel: String {
        SessionManager.shared.isReadOnlyReview ? "Try importing photos on this iPhone" : "Add photos to the library"
    }

    private var libraryHeader: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 10) {
                libraryTitle
                Spacer(minLength: 0)
                libraryActions
            }
            VStack(alignment: .leading, spacing: 8) {
                libraryTitle
                libraryActions
            }
        }
        .padding(.horizontal, gutter)
        .padding(.top, 8)
        .padding(.bottom, expanded ? 8 : 12)
    }

    private var libraryTitle: some View {
        Text("Library")
            .font(.display(expanded ? 44 : 36, weight: .bold, relativeTo: .largeTitle))
            .foregroundStyle(KindredTheme.ink)
            .accessibilityAddTraits(.isHeader)
            .fixedSize(horizontal: true, vertical: false)
    }

    private var libraryActions: some View {
        HStack(spacing: 8) {
            if !gallery.photos.isEmpty { selectButton }
            Button {
                showUpload = true
            } label: {
                Label("Add Photos", systemImage: "plus")
                    .font(.body(15, weight: .semibold, relativeTo: .body))
                    .foregroundStyle(KindredTheme.onHighlight)
                    .padding(.horizontal, 14)
                    .frame(minHeight: 44)
                    .background(KindredTheme.highlight, in: Capsule())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(uploadAccessibilityLabel)
        }
        .fixedSize(horizontal: true, vertical: false)
    }

    private var selectButton: some View {
        Button("Select") { gallery.beginSelecting() }
            .font(.body(15, weight: .semibold, relativeTo: .body))
            .foregroundStyle(KindredTheme.accent)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
            .accessibilityIdentifier("library.select")
    }

    private var chipHeader: some View {
        HStack(spacing: 6) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(primaryScopes) { item in
                        Button {
                            if item == .events { eventSection = nil }
                            scope = item
                        } label: {
                            HStack(spacing: 6) {
                                if expanded, let symbol = item.symbol {
                                    Image(systemName: symbol).accessibilityHidden(true)
                                }
                                Text(expanded && item == .all ? "All Photos" : item.rawValue)
                            }
                            .font(.body(15, weight: scope == item ? .semibold : .medium, relativeTo: .body))
                            .foregroundStyle(scope == item ? KindredTheme.onHighlight : KindredTheme.inkSecondary)
                            .padding(.horizontal, expanded ? 16 : 12)
                            .frame(minHeight: 36)
                            .background(scope == item ? KindredTheme.highlight : KindredTheme.fillStrong, in: Capsule())
                            .frame(minHeight: 44)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(scope == item ? .isSelected : [])
                    }
                }
            }
            Button {
                scope = .categories
            } label: {
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 5) {
                        Text("Categories")
                        Image(systemName: "chevron.right")
                            .font(.system(size: 11, weight: .semibold))
                    }
                    .fixedSize()
                    Image(systemName: "square.grid.2x2")
                }
                .font(.body(14, weight: .semibold, relativeTo: .body))
                .foregroundStyle(categoryActive ? KindredTheme.onHighlight : KindredTheme.ink)
                .padding(.horizontal, 12)
                .frame(minHeight: 36)
                .background(categoryActive ? KindredTheme.highlight : Color.clear, in: Capsule())
                .overlay(Capsule().strokeBorder(KindredTheme.hairlineStrong))
                .frame(minHeight: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Categories")
            .accessibilityAddTraits(categoryActive ? .isSelected : [])
        }
        .padding(.horizontal, gutter)
    }

    private var categoryColumns: [GridItem] {
        [GridItem(.adaptive(minimum: 145), spacing: 9)]
    }

    @ViewBuilder
    private var eventHeader: some View {
        chipHeader
        Button {
            eventSection = nil
        } label: {
            Label("All event types", systemImage: "chevron.left")
                .font(.kindredBody)
                .frame(minHeight: 44)
        }
        .padding(.horizontal, gutter)
    }

    private func categoryBrowser(eventsOnly: Bool) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text(eventsOnly ? "Events" : "Categories")
                    .font(.display(34, relativeTo: .largeTitle))
                    .foregroundStyle(KindredTheme.ink)
                    .accessibilityAddTraits(.isHeader)
                    .padding(.horizontal, gutter)
                chipHeader

                VStack(alignment: .leading, spacing: 12) {
                    if !eventsOnly { categoryHeading("Events") }
                    LazyVGrid(columns: categoryColumns, spacing: 9) {
                        ForEach(Album.EventSection.allCases, id: \.self) { section in
                            Button {
                                eventSection = section
                                scope = .events
                            } label: {
                                categoryLabel(section.rawValue)
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel(section.rawValue)
                            .accessibilityIdentifier("library.eventType.\(section.rawValue)")
                        }
                        NavigationLink {
                            OtherLibraryEventsView()
                        } label: {
                            categoryLabel("Other Events")
                        }
                        .buttonStyle(.plain)
                    }
                    if !eventsOnly {
                        categoryHeading("Photography")
                        scopeGrid([.professional, .videos])
                        categoryHeading("Subjects and places")
                        scopeGrid([.people, .animals, .locations, .scenes, .vehicles, .objects])
                    }
                }
                .padding(.horizontal, gutter)
            }
            .padding(.vertical, 8)
        }
    }

    private func categoryHeading(_ title: String) -> some View {
        Text(title)
            .font(.kindredH2)
            .foregroundStyle(KindredTheme.ink)
            .accessibilityAddTraits(.isHeader)
    }

    private func scopeGrid(_ scopes: [Scope]) -> some View {
        LazyVGrid(columns: categoryColumns, spacing: 9) {
            ForEach(scopes) { item in
                Button {
                    scope = item
                } label: {
                    categoryLabel(item.rawValue)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(item.rawValue)
                .accessibilityIdentifier("library.category.\(item.rawValue)")
            }
        }
    }

    private func categoryLabel(_ title: String) -> some View {
        HStack(spacing: 6) {
            Text(title)
                .font(.body(14, weight: .semibold, relativeTo: .body))
            Spacer(minLength: 2)
            Image(systemName: "chevron.right")
                .font(.system(size: 10, weight: .semibold))
                .accessibilityHidden(true)
        }
        .foregroundStyle(KindredTheme.ink)
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .frame(minHeight: 48)
        .background(KindredTheme.sheet, in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(KindredTheme.hairline))
        .contentShape(Rectangle())
    }

    private struct JournalSection: Identifiable {
        let id: String
        let month: Date?
        let isSingleDay: Bool
        var days: [PhotoDay]

        var title: String {
            if isSingleDay, let date = days.first?.date {
                return date.formatted(.dateTime.month(.wide).day())
            }
            return month?.formatted(.dateTime.month(.wide).year()) ?? "Undated"
        }
    }

    private var journalSections: [JournalSection] {
        var sections: [JournalSection] = []
        for day in gallery.days {
            let month = day.date.flatMap { Calendar.current.dateInterval(of: .month, for: $0)?.start }
            let hasFullDay = day.date != nil && day.photos.count >= 3
            if let last = sections.last, last.month == month, !last.isSingleDay, !hasFullDay {
                sections[sections.count - 1].days.append(day)
            } else {
                sections.append(JournalSection(id: day.id, month: month, isSingleDay: hasFullDay, days: [day]))
            }
        }
        return sections
    }

    private func journalSection(_ section: JournalSection, columns: Int, width: CGFloat) -> some View {
        let photos = section.days.flatMap(\.photos)
        let labels = section.days.reduce(into: [String: String]()) { result, day in
            if !section.isSingleDay, let photo = day.photos.first, let date = day.date {
                result[photo.id] = date.formatted(.dateTime.month(.abbreviated).day())
            }
        }
        return VStack(alignment: .leading, spacing: 9) {
            Text(section.title)
                .font(.display(29, weight: .bold, relativeTo: .title2))
                .foregroundStyle(KindredTheme.ink)
                .accessibilityAddTraits(.isHeader)
                .frame(maxWidth: .infinity, minHeight: gallery.isSelecting ? 44 : nil, alignment: .leading)
                .contentShape(Rectangle())
                .if(section.isSingleDay) { heading in
                    heading.onLongPressGesture { gallery.selectDay(section.days[0]) }
                        .accessibilityAction(named: Text("Select this day")) { gallery.selectDay(section.days[0]) }
                }
            photoGrid(photos, columns: columns, journalWidth: width, labels: labels) { photo in
                if let day = section.days.first(where: { $0.photos.first?.id == photo.id }) {
                    gallery.selectDay(day)
                }
            }
        }
        .padding(.horizontal, gutter)
        .padding(.bottom, 21)
    }

    private func daySection(_ day: PhotoDay, columns: Int) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(day.date?.formatted(date: .long, time: .omitted) ?? "Undated")
                .font(.display(22, weight: .bold, relativeTo: .title3))
                .foregroundStyle(KindredTheme.ink)
                .accessibilityAddTraits(.isHeader)
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
                .onLongPressGesture { gallery.selectDay(day) }
                .accessibilityAction(named: Text("Select this day")) { gallery.selectDay(day) }
            photoGrid(day.photos, columns: columns)
        }
        .padding(.horizontal, gutter)
        .padding(.bottom, 22)
    }

    private func photoGrid(
        _ photos: [LibraryPhoto], columns: Int, journalWidth: CGFloat? = nil, labels: [String: String] = [:],
        onSelectDate: ((LibraryPhoto) -> Void)? = nil
    ) -> some View {
        VStack(spacing: 0) {
            MosaicGrid(
                photos: photos,
                columns: columns,
                spacing: tileGap,
                isSelecting: gallery.isSelecting,
                selection: gallery.selection,
                squareTileRadius: 12,
                journalWidth: journalWidth,
                dateLabel: { labels[$0.id] },
                onSelectDate: gallery.isSelecting ? onSelectDate : nil,
                onTap: { photo in
                    if gallery.isSelecting {
                        gallery.toggleSelection(photo)
                    } else {
                        viewing = photo
                    }
                },
                onLongPress: { photo in gallery.beginSelecting(with: photo) },
                onSweep: { gallery.addToSelection($0) }
            )
            if let last = photos.last {
                Color.clear.frame(height: 1)
                    .task(id: last.id) { await gallery.loadMoreIfNeeded(currentItem: last) }
            }
        }
    }

    private func mosaicSkeleton(columns: Int) -> some View {
        let tracks = Array(repeating: GridItem(.flexible(), spacing: tileGap), count: columns)
        return LazyVGrid(columns: tracks, spacing: tileGap) {
            ForEach(0..<(columns * 3), id: \.self) { _ in
                RoundedRectangle(cornerRadius: 12)
                    .fill(KindredTheme.tile)
                    .aspectRatio(1, contentMode: .fit)
            }
        }
        .padding(.horizontal, gutter)
        .accessibilityHidden(true)
    }

    private var emptyState: some View {
        VStack(spacing: 10) {
            Text("Your library is empty.")
                .font(.kindredH3)
                .foregroundStyle(KindredTheme.ink)
            Text("Photos appear here once they have been backed up to your household server.")
                .font(.kindredBody)
                .foregroundStyle(KindredTheme.inkBody)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 40)
        .padding(.top, 70)
    }

    private var loadError: some View {
        VStack(spacing: 12) {
            Text("Couldn’t load your library.")
                .font(.kindredH3)
                .foregroundStyle(KindredTheme.ink)
                .multilineTextAlignment(.center)
            KindredButton(title: "Try again", style: .ghost) {
                Task { await load() }
            }
            .accessibilityIdentifier("library.retry")
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 40)
        .padding(.top, 70)
    }

    // MARK: - Select mode nav bar

    private var selectionNavBar: some View {
        HStack(spacing: 10) {
            Button("Done") {
                withAnimation(KindredTheme.ease(0.2)) { gallery.endSelecting() }
            }
            .font(.body(15, weight: .bold, relativeTo: .headline))
            .foregroundStyle(KindredTheme.accent)

            Spacer()

            Text(gallery.selectionTitle)
                .font(.display(15, weight: .semibold, relativeTo: .headline))
                .foregroundStyle(KindredTheme.ink)
                .accessibilityAddTraits(.isHeader)

            Spacer()

            Button(gallery.hasMore ? "Select loaded" : "Select all") { gallery.selectAll() }
                .font(.body(15, weight: .semibold, relativeTo: .headline))
                .foregroundStyle(KindredTheme.accent)
        }
        .padding(.horizontal, gutter)
        .padding(.vertical, 12)
        .background(KindredTheme.bg)
        .overlay(alignment: .bottom) {
            Rectangle().fill(KindredTheme.hairline).frame(height: 1)
        }
    }

    // MARK: - Data

    private func load() async {
        await gallery.reload()
    }
}

private struct SelectionActionBar: View {
    let gutter: CGFloat
    let canvasWidth: CGFloat
    let isEmpty: Bool
    let onReview: () -> Void
    let onAlbum: () -> Void
    let onFavorite: () -> Void

    var body: some View {
        HStack(spacing: 18) {
            Button(action: onAlbum) { Label("Album", systemImage: "folder.badge.plus").labelStyle(.iconOnly) }
                .accessibilityLabel("Add to album")
            Button(action: onFavorite) { Label("Favorite", systemImage: "heart").labelStyle(.iconOnly) }
                .accessibilityLabel("Favorite selected items")
            KindredButton(title: "Review selection", isFullWidth: true, action: onReview)
                .accessibilityIdentifier("library.reviewSelection")
        }
        .font(.system(size: 20))
        .foregroundStyle(KindredTheme.accent)
        .buttonStyle(.borderless)
        .disabled(isEmpty)
        .padding(.horizontal, gutter)
        .padding(.vertical, 10)
        .frame(maxWidth: canvasWidth)
        .frame(maxWidth: .infinity)
        .background(KindredTheme.chrome.ignoresSafeArea(edges: .bottom))
        .overlay(alignment: .top) { Divider() }
    }
}
