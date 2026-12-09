import SwiftUI

struct LibraryCollectionsView<Header: View>: View {
    enum Kind {
        case events
        case professional
        case locations
        case categories(LibraryCategoryGroup)

        var title: String {
            switch self {
            case .events: "Events"
            case .professional: "Professional Photos"
            case .locations: "Locations"
            case .categories(.scenes): "Landmarks"
            case .categories(.objects): "Objects"
            }
        }
    }

    let kind: Kind
    @ViewBuilder var header: () -> Header
    @Environment(\.horizontalSizeClass) private var widthClass
    @State private var albums: [Album] = []
    @State private var categories: [LibraryCategory] = []
    @State private var locations: [LocationGroup] = []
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
            let sections = Dictionary(grouping: albums, by: \.eventSection)
            ForEach(Album.EventSection.allCases, id: \.self) { section in
                if let entries = sections[section], !entries.isEmpty {
                    Text(section.rawValue)
                        .font(.kindredTitle)
                        .accessibilityAddTraits(.isHeader)
                    albumGrid(entries)
                }
            }
            NavigationLink {
                OtherLibraryEventsView()
            } label: {
                Label("Other Events", systemImage: "calendar")
                    .font(.kindredTitle)
                    .frame(minHeight: 44)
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
                            HomeGalleryView(title: location.name, source: .collection(location.photos.map(\.asLibraryPhoto)))
                        } label: {
                            CollectionTile(title: location.name, photo: location.photos.first?.asLibraryPhoto,
                                           expanded: widthClass == .regular)
                        }
                        .buttonStyle(.plain)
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
                case .events:
                    albums = result.filter { $0.id != nil && $0.photo_count > 0 && $0.eventSection != nil }
                        .sorted { $0.eventDate > $1.eventDate }
                default:
                    albums = result.filter { $0.id != nil && $0.isProfessionalCollection }
                }
            case .locations:
                let result = demo.isActive ? [] : try await APIClient.shared.getLocations().locations
                guard !Task.isCancelled else { return }
                locations = result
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
}

private struct OtherLibraryEventsView: View {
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
