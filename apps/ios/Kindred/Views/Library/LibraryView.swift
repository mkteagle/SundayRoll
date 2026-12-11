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
        case livePhotos = "Live Photos"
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
            case .livePhotos: "livephoto"
            case .professional: "camera"
            case .vehicles: "car"
            case .locations: "mappin"
            case .scenes: "mountain.2"
            case .objects: "cube"
            }
        }
    }

    private struct Filters: Equatable {
        let media: MediaFilter
        let showLivePhotos: Bool
        let dateFrom: Date?
        let dateTo: Date?

        var narrowed: Bool { media != .all || !showLivePhotos || dateFrom != nil || dateTo != nil }
    }

    @AppStorage("library.showLivePhotos") private var showLivePhotos = true
    @State private var scope: Scope = .all
    @State private var libraryMedia: MediaFilter = .all
    @State private var dateFrom: Date?
    @State private var dateTo: Date?
    @State private var showDatePicker = false
    @State private var eventSection: Album.EventSection?
    @State private var categorySection: LibraryBrowseSection?
    @State private var showTogether = false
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
    private var filters: Filters {
        Filters(media: libraryMedia, showLivePhotos: libraryMedia != .all || showLivePhotos,
                dateFrom: dateFrom, dateTo: dateTo)
    }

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
                        if eventSection == .birthdays {
                            LibraryBirthdaysView { eventHeader }
                        } else if eventSection == .seasonal {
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
                    case .videos, .livePhotos:
                        VideosView(live: scope == .livePhotos, onSwitch: {
                            scope = scope == .livePhotos ? .videos : .livePhotos
                        }) { chipHeader }
                        .id(scope)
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
            .sheet(isPresented: $showTogether) { TogetherPickerView() }
            .sheet(isPresented: $showDatePicker) {
                LibraryCaptureDatePicker(dateFrom: $dateFrom, dateTo: $dateTo)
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
        .task(id: filters) { await load() }
    }

    // MARK: - Mosaic

    private func mosaicScreen(columns: Int, width: CGFloat) -> some View {
        ScrollView(showsIndicators: false) {
            LazyVStack(alignment: .leading, spacing: 0) {
                if !gallery.isSelecting {
                    libraryHeader
                    chipHeader
                    libraryFilterControls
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

    private var libraryFilterControls: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 16) {
                Menu {
                    Picker("Media type", selection: $libraryMedia) {
                        Text("All media").tag(MediaFilter.all)
                        Text("Photos").tag(MediaFilter.photo)
                        Text("Videos").tag(MediaFilter.video)
                    }
                } label: {
                    Label(mediaFilterLabel, systemImage: "photo.on.rectangle")
                }
                .accessibilityLabel("Media type")
                .accessibilityValue(mediaFilterLabel)
                .accessibilityIdentifier("library.mediaType")

                Button {
                    showDatePicker = true
                } label: {
                    Label(dateFrom == nil && dateTo == nil ? "Capture date" : "Capture date applied",
                          systemImage: "calendar")
                }
                .accessibilityIdentifier("library.captureDate")
            }
            .font(.kindredBody)
            .foregroundStyle(KindredTheme.accent)
            .frame(minHeight: 44, alignment: .leading)

            if libraryMedia == .all {
                Toggle("Show Live Photos", isOn: $showLivePhotos)
                    .font(.kindredBody)
                    .tint(KindredTheme.accent)
                    .accessibilityIdentifier("library.showLivePhotos")
            }
        }
        .padding(.horizontal, gutter)
        .padding(.bottom, 12)
    }

    private var mediaFilterLabel: String {
        switch libraryMedia {
        case .photo: "Photos"
        case .video: "Videos"
        default: "All media"
        }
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
                        .accessibilityIdentifier(item == .all ? "library.scope.all" : item.rawValue)
                    }
                }
            }
            Button {
                categorySection = nil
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
                Text(eventsOnly ? "Events" : categorySection?.title ?? "Categories")
                    .font(.display(34, relativeTo: .largeTitle))
                    .foregroundStyle(KindredTheme.ink)
                    .accessibilityAddTraits(.isHeader)
                    .padding(.horizontal, gutter)
                chipHeader

                VStack(alignment: .leading, spacing: 12) {
                    if eventsOnly {
                        LazyVGrid(columns: categoryColumns, spacing: 9) {
                            ForEach(Album.EventSection.allCases, id: \.self) { section in
                                Button {
                                    openEvent(section)
                                } label: {
                                    categoryLabel(section.rawValue)
                                }
                                .buttonStyle(.plain)
                                .accessibilityIdentifier("library.eventType.\(section.rawValue)")
                            }
                            NavigationLink { OtherLibraryEventsView() } label: { categoryLabel("Other Events") }
                                .buttonStyle(.plain)
                        }
                    } else if let categorySection {
                        Button {
                            self.categorySection = nil
                        } label: {
                            Label("All categories", systemImage: "chevron.left").frame(minHeight: 44)
                        }
                        LazyVGrid(columns: categoryColumns, spacing: 9) {
                            ForEach(categorySection.destinations) { destination in
                                categoryDestination(destination)
                            }
                        }
                    } else {
                        Text("Explore your library by what you remember.")
                            .font(.kindredBody)
                            .foregroundStyle(KindredTheme.inkSecondary)
                        LazyVGrid(columns: [GridItem(.adaptive(minimum: expanded ? 270 : 310), spacing: 16)], spacing: 16) {
                            ForEach(LibraryBrowseSection.allCases) { section in
                                VStack(alignment: .leading, spacing: 4) {
                                    Button {
                                        if section == .events { openEvent(nil) }
                                        else { categorySection = section }
                                    } label: {
                                        LibraryBrowseCard(section: section)
                                    }
                                    .buttonStyle(.plain)
                                    .accessibilityIdentifier("library.categorySection.\(section.rawValue)")
                                    if section == .events {
                                        LaunchEventShortcuts(onOpen: openEvent)
                                    }
                                }
                            }
                        }
                    }
                }
                .padding(.horizontal, gutter)
            }
            .padding(.vertical, 8)
        }
    }

    private func openEvent(_ event: Album.EventSection?) {
        eventSection = event
        scope = .events
    }

    @ViewBuilder
    private func categoryDestination(_ destination: LibraryBrowseDestination) -> some View {
        if destination == .favorites {
            NavigationLink {
                HomeGalleryView(title: destination.rawValue, source: .favorites)
            } label: { categoryLabel(destination.rawValue) }
            .buttonStyle(.plain)
        } else if destination == .colors {
            NavigationLink {
                List(LibraryColorSwatch.allCases) { color in
                    NavigationLink {
                        HomeGalleryView(title: color.title, source: .color(color))
                    } label: {
                        Label {
                            Text(color.title)
                        } icon: {
                            Circle().fill(Color(hex: UInt(color.rawValue, radix: 16) ?? 0)).frame(width: 24, height: 24)
                        }
                    }
                }
                .navigationTitle("Colors")
                .toolbar(.visible, for: .navigationBar)
            } label: { categoryLabel(destination.rawValue) }
            .buttonStyle(.plain)
        } else {
            Button {
                switch destination {
                case .people: scope = .people
                case .animals: scope = .animals
                case .together: showTogether = true
                case .locations: scope = .locations
                case .landmarks: scope = .scenes
                case .videos: scope = .videos
                case .livePhotos: scope = .livePhotos
                case .professional: scope = .professional
                case .objects: scope = .objects
                case .vehicles: scope = .vehicles
                case .favorites, .colors: break
                }
            } label: {
                categoryLabel(destination.rawValue)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("library.category.\(destination.rawValue)")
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
            Text(filters.narrowed ? "No items match these filters." : "Your library is empty.")
                .font(.kindredH3)
                .foregroundStyle(KindredTheme.ink)
            Text(filters.narrowed
                 ? "Change your filters to see more of your library."
                 : "Photos appear here once they have been backed up to your household server.")
                .font(.kindredBody)
                .foregroundStyle(KindredTheme.inkBody)
                .multilineTextAlignment(.center)
            if filters.narrowed {
                Button("Clear filters") {
                    libraryMedia = .all
                    showLivePhotos = true
                    dateFrom = nil
                    dateTo = nil
                }
                    .font(.kindredBody)
                    .foregroundStyle(KindredTheme.accent)
                    .padding(.vertical, 8)
            }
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
        let selected = filters
        gallery.media = selected.media
        gallery.includeLivePhotos = selected.showLivePhotos
        gallery.dateFrom = selected.dateFrom.map(Self.catalogDay)
        gallery.dateTo = selected.dateTo.map(Self.catalogDay)
        await gallery.reload()
    }

    private static func catalogDay(_ day: Date) -> String {
        let parts = Calendar(identifier: .gregorian).dateComponents([.year, .month, .day], from: day)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }
}

private struct LibraryCaptureDatePicker: View {
    @Binding var dateFrom: Date?
    @Binding var dateTo: Date?
    @Environment(\.dismiss) private var dismiss
    @State private var usesStart = false
    @State private var usesEnd = false
    @State private var start = Date.now
    @State private var end = Date.now

    private var invalidRange: Bool {
        usesStart && usesEnd && Calendar.current.compare(start, to: end, toGranularity: .day) == .orderedDescending
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Toggle("Set start date", isOn: $usesStart)
                    if usesStart { DatePicker("From", selection: $start, displayedComponents: .date) }
                    Toggle("Set end date", isOn: $usesEnd)
                    if usesEnd { DatePicker("Through", selection: $end, displayedComponents: .date) }
                } footer: {
                    if invalidRange { Text("The end date must be on or after the start date.") }
                }
                Button("Clear dates") {
                    usesStart = false
                    usesEnd = false
                }
                .disabled(!usesStart && !usesEnd)
            }
            .navigationTitle("Capture date")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Apply") {
                        dateFrom = usesStart ? start : nil
                        dateTo = usesEnd ? end : nil
                        dismiss()
                    }
                    .disabled(invalidRange)
                }
            }
        }
        .onAppear {
            usesStart = dateFrom != nil
            usesEnd = dateTo != nil
            start = dateFrom ?? .now
            end = dateTo ?? .now
        }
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

private struct LaunchEventShortcuts: View {
    let onOpen: (Album.EventSection) -> Void

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 16) { shortcuts }
            VStack(alignment: .leading) { shortcuts }
        }
        .font(.kindredBody)
        .foregroundStyle(KindredTheme.accent)
        .padding(.horizontal, 12)
    }

    private var shortcuts: some View {
        ForEach(LibraryBrowseSection.featuredEvents, id: \.self) { event in
            Button(event.rawValue) { onOpen(event) }
                .frame(minHeight: 44)
                .accessibilityIdentifier("library.featuredEvent.\(event.rawValue)")
        }
    }
}

private struct LibraryBrowseCard: View {
    let section: LibraryBrowseSection
    @State private var cover: LibraryPhoto?

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Color.clear
                .frame(height: 130)
                .frame(maxWidth: .infinity)
                .background(KindredTheme.fillStrong)
                .overlay {
                    if let cover {
                        KindredThumbnail(photo: cover)
                    } else {
                        Image(systemName: section.icon)
                            .font(.system(size: 30, weight: .medium))
                            .foregroundStyle(KindredTheme.inkSecondary)
                    }
                }
                .clipped()
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                Text(section.title).font(.kindredH3).foregroundStyle(KindredTheme.ink)
                Text(section.detail).font(.kindredBody).foregroundStyle(KindredTheme.inkSecondary)
            }
            .padding([.horizontal, .bottom], 12)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(KindredTheme.sheet)
        .clipShape(.rect(cornerRadius: 12))
        .accessibilityElement(children: .combine)
        .task { cover = await loadCover() }
    }

    private func loadCover() async -> LibraryPhoto? {
        let demo = DemoDataProvider.shared
        let api = APIClient.shared
        if demo.isActive {
            if section == .events { return demo.discoveryAlbums.first?.coverPhoto }
            return section == .photosAndVideos ? demo.libraryPage(media: .photo).photos.first : nil
        }
        switch section {
        case .events:
            return try? await api.albums().first { $0.eventSection != nil && $0.coverPhoto != nil }?.coverPhoto
        case .peopleAndPets:
            let page: LibraryPeopleCoverPage? = try? await api.get("/ugreen/people?limit=4&name_state=named")
            return page?.albums.compactMap(\.coverPhoto).first
        case .places, .things:
            let categories = try? await api.libraryCategories(group: section == .places ? .scenes : .objects)
            return section.cover(in: categories ?? [])
        case .photosAndVideos:
            return try? await api.libraryPhotos(media: .photo, limit: 1).photos.first
        }
    }
}

private struct LibraryBirthdaysView<Header: View>: View {
    @ViewBuilder var header: () -> Header
    @State private var birthdays: [LibraryBirthday] = []
    @State private var offset: Int? = 0
    @State private var loading = false
    @State private var failed = false

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 16) {
                Text("Birthdays").font(.display(34, relativeTo: .largeTitle))
                    .padding(.horizontal, KindredTheme.gutter)
                header()
                if failed {
                    Button("Couldn’t load birthdays. Try again") { failed = false }
                }
                if offset == nil && birthdays.isEmpty {
                    ContentUnavailableView("No birthday events yet", systemImage: "birthday.cake")
                }
                ForEach(birthdays) { event in
                    NavigationLink {
                        HomeGalleryView(title: event.name, source: .birthday(event.id))
                    } label: {
                        VStack(alignment: .leading) {
                            Text(event.name).font(.kindredH3)
                            Text(event.event_date).font(.kindredCaption)
                        }
                        .padding(.horizontal, KindredTheme.gutter)
                    }
                }
                if let offset, !failed {
                    ProgressView()
                        .frame(maxWidth: .infinity)
                        .task(id: offset) { await load(offset) }
                }
            }
        }
    }

    private func load(_ offset: Int) async {
        guard self.offset == offset, !loading else { return }
        loading = true
        defer { loading = false }
        if DemoDataProvider.shared.isActive {
            self.offset = nil
            return
        }
        do {
            let page = try await APIClient.shared.libraryBirthdays(offset: offset)
            try Task.checkCancellation()
            var seen = Set(birthdays.map(\.id))
            birthdays += page.events.filter { seen.insert($0.id).inserted }
            self.offset = page.next_offset.flatMap { $0 > offset ? $0 : nil }
        } catch {
            if !Task.isCancelled { failed = true }
        }
    }
}
