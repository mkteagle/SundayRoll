import SwiftUI

struct LibraryCollectionsView<Header: View>: View {
    enum Kind {
        case events(Album.EventSection)
        case professional
        case locations
        case categories(LibraryCategoryGroup)

        var title: String {
            switch self {
            case .events(let section): section.rawValue
            case .professional: "Professional Photos"
            case .locations: "Locations"
            case .categories(.scenes): "Landmarks"
            case .categories(.objects): "Objects"
            case .categories(.animals): "Animals"
            }
        }
    }

    let kind: Kind
    @ViewBuilder var header: () -> Header
    @Environment(\.horizontalSizeClass) private var widthClass
    @State private var albums: [Album] = []
    @State private var categories: [LibraryCategory] = []
    @State private var locations: [LibraryLocationsPage.Location] = []
    @State private var locationOffset: Int?
    @State private var loadingLocations = false
    @State private var locationPageFailed = false
    @State private var isLoading = true
    @State private var failed = false

    private var grid: [GridItem] { [GridItem(.adaptive(minimum: 144), spacing: 14)] }

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 20) {
                Text(kind.title)
                    .font(.display(34, weight: .bold, relativeTo: .largeTitle))
                    .foregroundStyle(KindredTheme.ink)
                    .accessibilityAddTraits(.isHeader)
                    .padding(.horizontal, KindredTheme.gutter)
                header()
                Group {
                    if isLoading {
                        ProgressView().frame(maxWidth: .infinity).padding(24)
                    } else if failed {
                        ContentUnavailableView {
                            Label("Couldn’t load \(kind.title.lowercased())", systemImage: "photo")
                        } actions: {
                            Button("Try again") { Task { await load() } }
                        }
                    } else {
                        collections
                    }
                }
                .padding(.horizontal, KindredTheme.gutter)
            }
            .padding(.vertical, 8)
        }
        .task { await load() }
        .refreshable { await load() }
    }

    @ViewBuilder
    private var collections: some View {
        switch kind {
        case .events:
            if albums.isEmpty {
                ContentUnavailableView("No events in this category yet", systemImage: "calendar")
            } else {
                albumGrid(albums)
            }
        case .professional:
            if albums.isEmpty {
                ContentUnavailableView("No professional photos yet", systemImage: "camera")
            } else {
                albumGrid(albums, media: .photo)
            }
        case .locations:
            if locations.isEmpty {
                ContentUnavailableView("No locations yet", systemImage: "mappin")
            } else {
                LazyVGrid(columns: grid, alignment: .leading, spacing: 14) {
                    ForEach(locations) { location in
                        NavigationLink {
                            HomeGalleryView(title: location.name, source: .location(location.id))
                        } label: {
                            CollectionTile(title: location.name, photo: location.photos.first,
                                           expanded: widthClass == .regular)
                        }
                        .buttonStyle(.plain)
                    }
                }
                if let locationOffset {
                    if locationPageFailed {
                        Button("Couldn’t load more locations. Try again") { locationPageFailed = false }
                    } else {
                        ProgressView()
                            .frame(maxWidth: .infinity)
                            .task(id: locationOffset) { await loadLocations(after: locationOffset) }
                    }
                }
            }
        case .categories:
            if categories.isEmpty {
                ContentUnavailableView("No \(kind.title.lowercased()) yet", systemImage: "photo")
            } else {
                LazyVGrid(columns: grid, alignment: .leading, spacing: 14) {
                    ForEach(categories) { category in
                        NavigationLink {
                            HomeGalleryView(title: category.name, source: .category(label: category.id))
                        } label: {
                            CollectionTile(title: category.name, photo: category.coverPhoto,
                                           expanded: widthClass == .regular)
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
    }

    private func albumGrid(_ entries: [Album], media: MediaFilter = .all) -> some View {
        LazyVGrid(columns: grid, alignment: .leading, spacing: 14) {
            ForEach(entries) { album in
                if let id = album.id {
                    NavigationLink {
                        HomeGalleryView(title: album.name, source: .album(id: id), media: media,
                                        eventAlbumID: album.eventSection == nil ? nil : id)
                    } label: {
                        HomeAlbumTile(album: album, albumID: id, expanded: widthClass == .regular)
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("library.collection.\(id)")
                }
            }
        }
    }

    private func load() async {
        do {
            let demo = DemoDataProvider.shared
            switch kind {
            case .events, .professional:
                let result = demo.isActive ? demo.discoveryAlbums : try await APIClient.shared.albums()
                guard !Task.isCancelled else { return }
                switch kind {
                case .events(let section):
                    albums = result.filter { $0.id != nil && $0.photo_count > 0 && $0.eventSection == section }
                        .sorted { $0.eventDate > $1.eventDate }
                default:
                    albums = result.filter { $0.id != nil && $0.isProfessionalCollection }
                }
            case .locations:
                let result = demo.isActive ? nil : try await APIClient.shared.libraryLocations(offset: 0)
                guard !Task.isCancelled else { return }
                locations = result?.locations ?? []
                locationOffset = result?.next_offset
                locationPageFailed = false
            case .categories(let group):
                let result = demo.isActive ? [] : try await APIClient.shared.libraryCategories(group: group)
                guard !Task.isCancelled else { return }
                categories = result
            }
            failed = false
        } catch {
            guard !Task.isCancelled else { return }
            failed = true
        }
        isLoading = false
    }

    private func loadLocations(after offset: Int) async {
        guard locationOffset == offset, !loadingLocations else { return }
        loadingLocations = true
        defer { loadingLocations = false }
        do {
            let page = try await APIClient.shared.libraryLocations(offset: offset)
            try Task.checkCancellation()
            guard locationOffset == offset else { return }
            var seen = Set(locations.map(\.id))
            locations += page.locations.filter { seen.insert($0.id).inserted }
            locationOffset = page.next_offset.flatMap { $0 > offset ? $0 : nil }
        } catch {
            if !Task.isCancelled { locationPageFailed = true }
        }
    }

}

struct SeasonalCollectionsView<Header: View>: View {
    var cardsOnly = false
    @ViewBuilder var header: () -> Header
    @Environment(\.horizontalSizeClass) private var widthClass
    @State private var selectedHoliday: SeasonalHoliday = .christmas
    @State private var collections: [SeasonalHoliday: [SeasonalCollection]] = [:]
    @State private var failed: Set<SeasonalHoliday> = []

    private var expanded: Bool { KindredTabletLayout.isExpanded(widthClass) }
    private var gutter: CGFloat { expanded ? KindredTabletLayout.gutter : KindredTheme.gutter }
    private var grid: [GridItem] { [GridItem(.adaptive(minimum: expanded ? 190 : 144), spacing: 14)] }

    private var holiday: SeasonalHoliday { cardsOnly ? .christmasCards : selectedHoliday }

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 12) {
                Text(cardsOnly ? SeasonalHoliday.christmasCards.title : "Seasonal")
                    .font(.display(34, weight: .bold, relativeTo: .largeTitle))
                    .foregroundStyle(KindredTheme.ink)
                    .accessibilityAddTraits(.isHeader)
                    .padding(.horizontal, gutter)
                header()
                VStack(alignment: .leading, spacing: 16) {
                    if !cardsOnly { holidayPicker }
                    holidayAlbums
                }
                .padding(.horizontal, gutter)
            }
            .padding(.vertical, 8)
        }
        .task(id: holiday) {
            let selected = holiday
            if collections[selected] == nil { await load(selected) }
        }
        .refreshable { await load(holiday) }
    }

    private var holidayPicker: some View {
        HStack {
            Text("Holiday")
                .font(.kindredLabel)
                .foregroundStyle(KindredTheme.ink)
                .accessibilityHidden(true)
            Spacer()
            Picker("Holiday", selection: $selectedHoliday) {
                ForEach(SeasonalHoliday.allCases.filter { $0 != .christmasCards }) { option in
                    Text(option.title).tag(option)
                }
            }
            .pickerStyle(.menu)
            .tint(KindredTheme.ink)
            .frame(minHeight: 44)
            .accessibilityIdentifier("library.seasonal.holiday")
        }
        .padding(.leading, 12)
        .background(KindredTheme.sheet, in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(KindredTheme.hairline).allowsHitTesting(false))
    }

    @ViewBuilder
    private var holidayAlbums: some View {
        if let albums = collections[holiday], !albums.isEmpty {
            LazyVGrid(columns: grid, alignment: .leading, spacing: 14) {
                ForEach(albums) { album in
                    let title = holiday.collectionTitle(year: album.year)
                    NavigationLink {
                        HomeGalleryView(title: title, source: .seasonal(holiday: holiday, year: album.year))
                    } label: {
                        CollectionTile(title: title, photo: album.coverPhoto, expanded: expanded,
                                       subtitle: album.count == 1 ? "1 item" : "\(album.count.formatted()) items")
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("library.seasonal.\(holiday.id).\(album.year)")
                }
            }
            .id(holiday)
        }

        if failed.contains(holiday) {
            ContentUnavailableView {
                Label("Couldn’t load \(holiday.title) albums", systemImage: "photo")
            } actions: {
                Button("Try again") { Task { await load(holiday) } }
            }
        } else if collections[holiday] == nil {
            ProgressView()
                .accessibilityLabel("Loading holiday albums")
                .frame(maxWidth: .infinity)
                .padding(24)
        } else if collections[holiday]?.isEmpty == true {
            ContentUnavailableView("No \(holiday.title) albums yet", systemImage: "calendar")
        }
    }

    private func load(_ selection: SeasonalHoliday) async {
        failed.remove(selection)
        do {
            let demo = DemoDataProvider.shared
            let result = demo.isActive
                ? demo.seasonalCollections(holiday: selection)
                : try await APIClient.shared.seasonalCollections(holiday: selection)
            guard !Task.isCancelled else { return }
            collections[selection] = result
        } catch {
            if !Task.isCancelled { failed.insert(selection) }
        }
    }
}

struct OtherLibraryEventsView: View {
    @State private var events: [LibraryEvent] = []
    @State private var count = 0
    @State private var isLoading = false
    @State private var hasLoaded = false
    @State private var failed = false

    var body: some View {
        List {
            ForEach(events) { event in
                NavigationLink {
                    HomeGalleryView(title: event.title, source: .collection(event.photos))
                } label: {
                    VStack(alignment: .leading) {
                        Text(event.title)
                        if event.custom_name != nil { Text(event.name).foregroundStyle(.secondary) }
                    }
                }
            }
            if isLoading {
                ProgressView()
            } else if failed {
                Button("Couldn’t load events. Try again") { Task { await load() } }
            } else if events.count < count {
                Button("Load more events") { Task { await load() } }
            } else if hasLoaded && events.isEmpty {
                ContentUnavailableView("No other events yet", systemImage: "calendar")
            }
        }
        .navigationTitle("Other Events")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.visible, for: .navigationBar)
        .task { if !hasLoaded { await load() } }
    }

    private func load() async {
        guard !isLoading else { return }
        isLoading = true
        defer { isLoading = false }
        do {
            let page = DemoDataProvider.shared.isActive
                ? LibraryEventsPage(events: [], count: 0)
                : try await APIClient.shared.libraryEvents(offset: events.count)
            guard !Task.isCancelled else { return }
            events.append(contentsOf: page.events)
            count = page.count
            hasLoaded = true
            failed = false
        } catch {
            if !Task.isCancelled { failed = true }
        }
    }
}
