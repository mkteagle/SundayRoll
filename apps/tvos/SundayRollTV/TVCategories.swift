import SwiftUI

struct TVCategories: View {
    let open: (TVPage) -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                Text("Categories").tvTitle()
                Text("Explore your library by what you remember.")
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 26), count: 3), spacing: 26) {
                    ForEach(LibraryBrowseSection.allCases) { section in
                        TVButton(action: { open(.categorySection(section)) }) {
                            TVBrowseSectionCard(section: section)
                        }
                        .accessibilityIdentifier("tv.categorySection.\(section.rawValue)")
                    }
                }
                HStack(spacing: 22) {
                    ForEach(LibraryBrowseSection.featuredEvents, id: \.self) { event in
                        TVButton(action: { open(.event(event)) }) { TVPill(title: event.rawValue, icon: "calendar") }
                    }
                }
            }
            .padding(24)
        }
    }
}

private struct TVBrowseSectionCard: View {
    @Environment(TVModel.self) private var model
    let section: LibraryBrowseSection
    @State private var coverID: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            TVCoverCard(photoID: coverID, title: section.title, symbol: section.icon)
                .frame(height: 224)
            Text(section.detail).font(.system(size: 25))
                .frame(maxWidth: .infinity, alignment: .leading)
                .lineLimit(2)
                .padding(.horizontal, 8)
        }
        .task { coverID = await cover() }
    }

    private func cover() async -> String? {
        switch section {
        case .events:
            let page: AlbumsResponse? = try? await model.get("albums")
            return page?.albums.first { $0.eventSection != nil && $0.cover_photo_id != nil }?.cover_photo_id
        case .peopleAndPets:
            let page: LibraryPeopleCoverPage? = try? await model.get("ugreen/people", [
                URLQueryItem(name: "limit", value: "4"), URLQueryItem(name: "name_state", value: "named"),
            ])
            return page?.albums.compactMap(\.cover_photo_id).first
        case .photosAndVideos:
            return try? await TVPhotoSource.library(.photo).page(using: model, limit: 1).photos.first?.id
        case .places, .things:
            let page: LibraryCategoriesResponse? = try? await model.get("ugreen/categories", [
                URLQueryItem(name: "group", value: section == .places ? "scenes" : "objects"),
            ])
            return section.cover(in: page?.categories ?? [])?.id
        }
    }
}

struct TVCategorySection: View {
    let section: LibraryBrowseSection
    let open: (TVPage) -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 26) {
                Text(section.title).tvTitle()
                let columns = Array(repeating: GridItem(.flexible(), spacing: 22), count: 3)
                if section == .events {
                    LazyVGrid(columns: columns, alignment: .leading, spacing: 24) {
                        ForEach(Album.EventSection.allCases, id: \.self) { event in
                            TVButton(action: { open(.event(event)) }) {
                                TVPill(title: event.rawValue, icon: "calendar")
                            }
                        }
                    }
                } else {
                    LazyVGrid(columns: columns, alignment: .leading, spacing: 24) {
                        ForEach(section.destinations) { destination in
                            TVButton(action: { open(.category(destination)) }) {
                                TVPill(title: destination.rawValue)
                            }
                        }
                    }
                }
            }
            .padding(24)
        }
    }
}

struct TVCategoryColors: View {
    let open: (TVPage) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 26) {
            Text("Colors").tvTitle()
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 22), count: 3), spacing: 24) {
                ForEach(LibraryColorSwatch.allCases) { color in
                    TVButton(action: { open(.color(color)) }) {
                        HStack(spacing: 18) {
                            if let rgb = UInt32(color.rawValue, radix: 16) {
                                Circle().fill(Color(red: Double(rgb >> 16) / 255, green: Double((rgb >> 8) & 255) / 255,
                                                   blue: Double(rgb & 255) / 255)).frame(width: 48, height: 48)
                            }
                            TVPill(title: color.title)
                        }
                    }
                }
            }
        }
        .padding(24)
    }
}

struct TVCategoryFolders: View {
    enum Source {
        case event(Album.EventSection), labels(LibraryCategoryGroup, String), locations, vehicles, professional

        var title: String {
            switch self {
            case .event(let section): section.rawValue
            case .labels(_, let title): title
            case .locations: "Locations"
            case .vehicles: "Vehicles"
            case .professional: "Professional Photos"
            }
        }
    }

    private struct Folder: Identifiable {
        let id: String
        let name: String
        let coverID: String?
        let page: TVPage
    }

    @Environment(TVModel.self) private var model
    let source: Source
    let open: (TVPage) -> Void
    @State private var folders: [Folder] = []
    @State private var offset: Int? = 0
    @State private var failed: String?
    @State private var loading = false
    @State private var holiday = SeasonalHoliday.christmas
    @State private var holidayGeneration = UUID()

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 24) {
                Text(source.title).tvTitle()
                if case .event(.seasonal) = source {
                    ScrollView(.horizontal) {
                        HStack(spacing: 18) {
                            ForEach(SeasonalHoliday.allCases.filter { $0 != .christmasCards }) { option in
                                TVButton(action: {
                                    guard holiday != option else { return }
                                    holidayGeneration = UUID()
                                    holiday = option
                                    folders = []
                                    offset = 0
                                    failed = nil
                                    loading = false
                                }) {
                                    TVPill(title: option.title, selected: option == holiday)
                                }
                            }
                        }
                    }
                }
                if let failed { TVStatus(message: failed, retry: { self.failed = nil }) }
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 26), count: 4), spacing: 26) {
                    ForEach(folders) { folder in
                        TVButton(action: { open(folder.page) }) {
                            TVCoverCard(photoID: folder.coverID, title: folder.name)
                        }
                    }
                }
                if let offset, failed == nil {
                    TVPageTail(cursor: offset, load: load).id(holidayGeneration)
                } else if folders.isEmpty && failed == nil {
                    TVStatus(message: "There’s nothing here yet.")
                }
            }
            .padding(24)
        }
    }

    private func load(_ offset: Int) async {
        guard self.offset == offset, !loading else { return }
        let generation = holidayGeneration
        loading = true
        defer { if holidayGeneration == generation { loading = false } }
        do {
            let (page, next) = try await fetch(offset)
            try Task.checkCancellation()
            guard holidayGeneration == generation else { return }
            var seen = Set(folders.map(\.id))
            folders += page.filter { seen.insert($0.id).inserted }
            self.offset = next.flatMap { $0 > offset ? $0 : nil }
        } catch {
            if !Task.isCancelled && holidayGeneration == generation { failed = error.localizedDescription }
        }
    }

    private func fetch(_ offset: Int) async throws -> ([Folder], Int?) {
        let offsetParam = URLQueryItem(name: "offset", value: String(offset))
        switch source {
        case .event(.birthdays):
            let page: LibraryBirthdaysPage = try await model.get("birthday-events", [offsetParam])
            return (page.events.map { Folder(id: $0.id, name: $0.name, coverID: $0.cover_photo_id, page: .birthday($0)) }, page.next_offset)
        case .event(.seasonal), .event(.christmasCards):
            let selected: SeasonalHoliday
            if case .event(.christmasCards) = source { selected = .christmasCards } else { selected = holiday }
            let response: SeasonalCollectionsResponse = try await model.get("library/seasonal", [
                URLQueryItem(name: "holiday", value: selected.rawValue),
            ])
            return (response.collections.map {
                Folder(id: String($0.year), name: selected.collectionTitle(year: $0.year),
                       coverID: $0.cover_photo_id, page: .holiday(selected, $0.year))
            }, nil)
        case .event(let event):
            return (try await albums { $0.eventSection == event }.map {
                Folder(id: $0.id ?? $0.name, name: $0.name, coverID: $0.cover_photo_id, page: .album($0))
            }, nil)
        case .professional:
            return (try await albums { $0.isProfessionalCollection }.map {
                Folder(id: $0.id ?? $0.name, name: $0.name, coverID: $0.cover_photo_id, page: .professionalAlbum($0))
            }, nil)
        case .locations:
            let page: LibraryLocationsPage = try await model.get("locations", [
                URLQueryItem(name: "limit", value: "40"), offsetParam,
            ])
            return (page.locations.map {
                let id = $0.id
                return Folder(id: id, name: $0.name, coverID: $0.photos.first?.id, page: .location(id, $0.name))
            }, page.next_offset)
        case .labels(let group, _): return (try await labels(group), nil)
        case .vehicles:
            let objects = try await labels(.objects)
            return (objects.filter {
                ["Cars", "Bicycles", "Airplanes", "Trains", "Motorcycles", "Buses", "Fire trucks"].contains($0.name)
            }, nil)
        }
    }

    private func albums(where matches: (Album) -> Bool) async throws -> [Album] {
        let page: AlbumsResponse = try await model.get("albums")
        return page.albums.filter { $0.id != nil && matches($0) }.sorted { $0.eventDate > $1.eventDate }
    }

    private func labels(_ group: LibraryCategoryGroup) async throws -> [Folder] {
        let page: LibraryCategoriesResponse = try await model.get("ugreen/categories", [
            URLQueryItem(name: "group", value: group.rawValue),
        ])
        return page.categories.map {
            Folder(id: $0.id, name: $0.name, coverID: $0.cover_photo_id, page: .label($0.id, $0.name))
        }
    }
}
