import SwiftUI

private enum TVTab: String, CaseIterable {
    case home = "Home"
    case library = "Library"
    case albums = "Albums"
    case people = "People"
    case search = "Search"
}

enum TVPage: Hashable {
    case timeline, favorites, videos, together, settings, appearance, heroPicker
    case categories
    case categorySection(LibraryBrowseSection)
    case category(LibraryBrowseDestination)
    case event(Album.EventSection)
    case birthday(LibraryBirthday)
    case holiday(SeasonalHoliday, Int)
    case color(LibraryColorSwatch)
    case label(String, String)
    case location(String, String)
    case professionalAlbum(Album)
    case album(Album)
    case person(TVPerson)
}

struct TVLibraryShell: View {
    @Environment(\.tvColors) private var colors
    @State private var tab: TVTab = .home
    @State private var path: [TVPage] = []

    var body: some View {
        NavigationStack(path: $path) {
            VStack(spacing: 20) {
                header
                Group {
                    switch tab {
                    case .home: TVHome(open: open)
                    case .library: TVLibrary(open: open)
                    case .albums: TVAlbums(open: open)
                    case .people: TVPeople(open: open)
                    case .search: TVSearch()
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            }
            .navigationDestination(for: TVPage.self) { page in
                VStack(spacing: 22) {
                    HStack(spacing: 32) {
                        TVBrand()
                        Spacer()
                        TVButton(action: { if !path.isEmpty { path.removeLast() } }) {
                            TVPill(title: "Back", icon: "chevron.left")
                        }
                    }
                    .padding(.horizontal, 18)
                    destination(page)
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                }
                .foregroundStyle(colors.ink)
                .background(colors.background.ignoresSafeArea())
            }
        }
        .background(colors.background.ignoresSafeArea())
    }

    private var header: some View {
        HStack(spacing: 18) {
            TVBrand()
            Spacer(minLength: 14)
            ForEach(TVTab.allCases, id: \.self) { item in
                TVButton(action: { tab = item }) { TVPill(title: item.rawValue, selected: tab == item) }
                    .accessibilityAddTraits(tab == item ? .isSelected : [])
            }
            Spacer(minLength: 14)
            TVButton(action: { open(.settings) }) {
                Image(systemName: "gearshape")
                    .font(.system(size: 28, weight: .semibold))
                    .frame(width: 66, height: 60)
                    .background(colors.surface, in: .rect(cornerRadius: 14))
            }
            .accessibilityLabel("Settings")
        }
        .padding(.horizontal, 18)
    }

    private func open(_ page: TVPage) { path.append(page) }

    @ViewBuilder
    private func destination(_ page: TVPage) -> some View {
        switch page {
        case .categories: TVCategories(open: open)
        case .categorySection(let section): TVCategorySection(section: section, open: open)
        case .category(let category): tvCategory(category)
        case .event(let event): TVCategoryFolders(source: .event(event), open: open)
        case .birthday(let event):
            TVPhotoCollection(title: event.name, source: .birthday(event.id), coverID: event.cover_photo_id)
        case .holiday(let holiday, let year):
            TVPhotoCollection(title: holiday.collectionTitle(year: year), source: .seasonal(holiday, year))
        case .color(let color): TVPhotoCollection(title: color.title, source: .color(color))
        case .label(let label, let title): TVPhotoCollection(title: title, source: .category(label))
        case .location(let id, let title): TVPhotoCollection(title: title, source: .location(id))
        case .professionalAlbum(let album):
            if let id = album.id {
                TVPhotoCollection(title: album.name, source: .professionalAlbum(id), coverID: album.cover_photo_id)
            }
        case .timeline: TVTimeline()
        case .favorites: TVPhotoCollection(title: "Favorites", source: .favorites)
        case .videos: TVPhotoCollection(title: "Videos", source: .library(.video))
        case .together: TVTogether()
        case .settings: TVSettings(open: open)
        case .appearance: TVAppearanceSettings(open: open)
        case .heroPicker: TVHeroPicker()
        case .album(let album):
            if let id = album.id {
                TVPhotoCollection(title: album.name, source: .album(id), coverID: album.cover_photo_id,
                                  caption: "\(album.photo_count) \(album.photo_count == 1 ? "photo" : "photos")")
            }
        case .person(let person):
            TVPhotoCollection(title: person.display_name, source: .person(person.id), coverID: person.cover_photo_id)
        }
    }

    @ViewBuilder
    private func tvCategory(_ destination: LibraryBrowseDestination) -> some View {
        switch destination {
        case .people: TVPeople(open: open)
        case .animals: TVCategoryFolders(source: .labels(.animals, destination.rawValue), open: open)
        case .together: TVTogether()
        case .locations: TVCategoryFolders(source: .locations, open: open)
        case .landmarks: TVCategoryFolders(source: .labels(.scenes, destination.rawValue), open: open)
        case .favorites: TVPhotoCollection(title: destination.rawValue, source: .favorites)
        case .videos: TVPhotoCollection(title: destination.rawValue, source: .library(.video))
        case .livePhotos: TVPhotoCollection(title: destination.rawValue, source: .library(.livePhoto))
        case .professional: TVCategoryFolders(source: .professional, open: open)
        case .objects: TVCategoryFolders(source: .labels(.objects, destination.rawValue), open: open)
        case .vehicles: TVCategoryFolders(source: .vehicles, open: open)
        case .colors: TVCategoryColors(open: open)
        }
    }

}

struct TVHeroBanner: View {
    @Environment(\.tvColors) private var colors
    var title: String
    var caption: String? = nil
    let photoID: String?
    let action: (() -> Void)?
    var height: CGFloat = 475

    var body: some View {
        ZStack(alignment: .leading) {
            if let photoID {
                TVImage(id: photoID, width: 1600)
            }
            LinearGradient(colors: [colors.background, colors.background.opacity(0.88),
                                    colors.background.opacity(0.18), .clear],
                           startPoint: .leading, endPoint: .trailing)
            VStack(alignment: .leading, spacing: 24) {
                Text(title).tvTitle(94)
                    .lineLimit(3)
                    .minimumScaleFactor(0.7)
                if let caption { Text(caption).font(.system(size: 31)).foregroundStyle(colors.secondary) }
                if let action {
                    TVButton(action: action) { TVPill(title: "Play slideshow", icon: "play.fill", selected: true) }
                }
            }
            .padding(.leading, 48)
            .frame(maxWidth: 720, alignment: .leading)
        }
        .frame(height: height)
        .clipShape(.rect(cornerRadius: 12))
        .padding(.horizontal, -16)
    }
}

private struct TVHome: View {
    @Environment(TVModel.self) private var model
    let open: (TVPage) -> Void
    @State private var photos: [LibraryPhoto] = []
    @State private var error: String?
    @State private var loading = true
    @State private var attempt = 0
    @State private var playback: TVPlayback?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 28) {
                if loading {
                    TVStatus(message: "Loading your library…", loading: true)
                } else if let error {
                    TVStatus(message: error, retry: { attempt += 1 })
                } else {
                    let stills = photos.filter { !$0.isVideo }
                    let hero = model.hero
                    let heroID = hero?.photoID ?? stills.first?.id ?? photos.first?.id
                    let photographTitle = hero?.title ?? stills.first?.photo_title ?? photos.first?.photo_title
                    let title = photographTitle.flatMap { $0.isEmpty ? nil : $0 } ?? "From your library"
                    TVHeroBanner(title: title, photoID: heroID,
                                 action: stills.isEmpty ? nil : { slideshow(stills, heroID: heroID) })
                    if photos.isEmpty {
                        TVStatus(message: "Photos and videos will appear here when they’re added to your library.")
                    } else {
                        TVGrid(photos: Array(photos.prefix(10))) { index in
                            playback = TVPlayback(photos: photos, index: index)
                        }
                    }
                    HStack(spacing: 25) {
                        TVButton(action: { open(.timeline) }) { TVPill(title: "Timeline", icon: "calendar") }
                        TVButton(action: { open(.favorites) }) { TVPill(title: "Favorites", icon: "heart") }
                        TVButton(action: { open(.videos) }) { TVPill(title: "Videos", icon: "film") }
                        TVButton(action: { open(.together) }) { TVPill(title: "Together", icon: "person.2") }
                    }
                }
            }
            .padding(20)
        }
        .task(id: attempt) {
            loading = true
            error = nil
            do {
                let page = try await TVPhotoSource.library(.all).page(using: model, limit: 24)
                try Task.checkCancellation()
                photos = page.photos
            } catch {
                if !Task.isCancelled { self.error = error.localizedDescription }
            }
            if !Task.isCancelled { loading = false }
        }
        .fullScreenCover(item: $playback) { TVViewer(playback: $0) }
    }

    private func slideshow(_ stills: [LibraryPhoto], heroID: String?) {
        let first = stills.firstIndex { $0.id == heroID } ?? 0
        playback = TVPlayback(photos: Array(stills[first...]) + Array(stills[..<first]), autoplay: true)
    }
}

private struct TVLibrary: View {
    let open: (TVPage) -> Void
    @State private var filter: MediaFilter = .all

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            HStack(spacing: 22) {
                Text("Library").tvTitle()
                Spacer()
                ForEach([MediaFilter.all, .photo, .video]) { item in
                    let label = item == .all ? "All photos" : item == .photo ? "Photos" : "Videos"
                    TVButton(action: { filter = item }) { TVPill(title: label, selected: filter == item) }
                }
                TVButton(action: { open(.categories) }) { TVPill(title: "Categories", icon: "square.grid.2x2") }
                TVButton(action: { open(.timeline) }) { TVPill(title: "Timeline", icon: "calendar") }
            }
            .padding(.horizontal, 20)
            TVPhotoCollection(title: nil, source: .library(filter))
                .id(filter)
        }
    }
}
