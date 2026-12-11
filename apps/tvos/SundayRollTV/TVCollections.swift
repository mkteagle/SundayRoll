import SwiftUI

enum TVPhotoSource: Hashable {
    case library(MediaFilter), favorites, album(String), person(String), together([String])
    case category(String), location(String), professionalAlbum(String), seasonal(SeasonalHoliday, Int)
    case birthday(String), color(LibraryColorSwatch)

    func page(using model: TVModel, cursor: String? = nil, limit: Int = 40,
              mediaOverride: MediaFilter? = nil) async throws -> LibraryPage {
        var path: String
        var query = [URLQueryItem(name: "limit", value: String(limit))]
        if let cursor { query.append(URLQueryItem(name: "cursor", value: cursor)) }
        switch self {
        case .library(let media):
            path = "library/photos"
            query.append(URLQueryItem(name: "media", value: (mediaOverride ?? media).rawValue))
        case .favorites:
            path = "favorites"
            if let mediaOverride { query.append(URLQueryItem(name: "media", value: mediaOverride.rawValue)) }
        case .album(let id):
            path = "library/photos"
            query.append(URLQueryItem(name: "album_id", value: id))
            if let mediaOverride { query.append(URLQueryItem(name: "media", value: mediaOverride.rawValue)) }
        case .category(let label):
            path = "ugreen/categories/photos"
            query.append(URLQueryItem(name: "label", value: label))
        case .location(let id):
            let offset = cursor.flatMap(Int.init) ?? 0
            let locations: LibraryLocationsPage = try await model.get("locations", [
                URLQueryItem(name: "place", value: id), URLQueryItem(name: "limit", value: String(limit)),
                URLQueryItem(name: "offset", value: String(offset)),
            ])
            let photos = locations.locations.first?.photos ?? []
            return LibraryPage(photos: mediaOverride == .photo ? photos.filter { !$0.isVideo } : photos,
                               next_cursor: locations.next_offset.map(String.init))
        case .professionalAlbum(let id):
            path = "library/photos"
            query += [URLQueryItem(name: "album_id", value: id), URLQueryItem(name: "professional", value: "true"),
                      URLQueryItem(name: "media", value: "photo")]
        case .seasonal(let holiday, let year):
            path = "library/photos"
            query += [URLQueryItem(name: "holiday", value: holiday.rawValue),
                      URLQueryItem(name: "seasonal_year", value: String(year))]
            if let mediaOverride { query.append(URLQueryItem(name: "media", value: mediaOverride.rawValue)) }
        case .birthday(let id):
            path = "birthday-events/\(id)/photos"
        case .color(let color):
            let photos: [LibraryPhoto] = try await model.get("search/color", [URLQueryItem(name: "hex", value: color.rawValue)])
            return LibraryPage(photos: photos, next_cursor: nil)
        case .person(let id):
            path = "ugreen/people/\(id)/photos"
            if let mediaOverride { query.append(URLQueryItem(name: "media", value: mediaOverride.rawValue)) }
        case .together(let ids):
            path = "ugreen/together"
            query += ids.map { URLQueryItem(name: "album_id", value: $0) }
        }
        return try await model.get(path, query)
    }
}

struct TVPhotoCollection: View {
    @Environment(TVModel.self) private var model
    @Environment(\.tvColors) private var colors
    let title: String?
    let source: TVPhotoSource
    var coverID: String? = nil
    var caption: String? = nil
    @State private var photos: [LibraryPhoto] = []
    @State private var cursor: String?
    @State private var error: String?
    @State private var loading = true
    @State private var loadingMore = false
    @State private var loadingSlideshow = false
    @State private var attempt = 0
    @State private var playback: TVPlayback?

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 29) {
                if let title {
                    if coverID != nil {
                        TVHeroBanner(title: title, caption: caption, photoID: coverID,
                                     action: photos.isEmpty || loadingSlideshow ? nil : startSlideshow, height: 440)
                    } else {
                        Text(title).tvTitle()
                    }
                }
                if loading || loadingSlideshow {
                    TVStatus(message: loading ? "Loading photos…" : "Preparing slideshow…", loading: true)
                }
                if let error {
                    TVStatus(message: error, retry: {
                        if cursor == nil { attempt += 1 } else { self.error = nil }
                    })
                }
                if !photos.isEmpty {
                    TVGrid(photos: photos) { index in playback = TVPlayback(photos: photos, index: index) }
                } else if !loading && cursor == nil && error == nil {
                    TVStatus(message: "There’s nothing here yet.")
                }
                if let cursor, !loading, error == nil {
                    TVPageTail(cursor: cursor, load: loadMore)
                }
            }
            .padding(20)
        }
        .task(id: attempt) {
            loading = true
            error = nil
            do {
                let page = try await source.page(using: model)
                try Task.checkCancellation()
                photos = page.photos
                cursor = page.next_cursor
            } catch {
                if !Task.isCancelled { self.error = error.localizedDescription }
            }
            if !Task.isCancelled { loading = false }
        }
        .fullScreenCover(item: $playback) { TVViewer(playback: $0) }
    }

    private func loadMore(_ cursor: String) async {
        guard self.cursor == cursor, !loadingMore else { return }
        loadingMore = true
        defer { loadingMore = false }
        do {
            let page = try await source.page(using: model, cursor: cursor)
            try Task.checkCancellation()
            var existing = Set(photos.map(\.id))
            photos += page.photos.filter { existing.insert($0.id).inserted }
            self.cursor = page.next_cursor == cursor ? nil : page.next_cursor
            error = nil
        } catch {
            if !Task.isCancelled { self.error = error.localizedDescription }
        }
    }

    private func startSlideshow() {
        guard !loadingSlideshow else { return }
        loadingSlideshow = true
        Task {
            defer { loadingSlideshow = false }
            do {
                let page = try await source.page(using: model, mediaOverride: .photo)
                let stills = page.photos.filter { !$0.isVideo }
                if stills.isEmpty {
                    error = "This collection has no photos for a slideshow."
                } else {
                    playback = TVPlayback(photos: stills, autoplay: true, slideshowSource: source,
                                          nextCursor: page.next_cursor)
                }
            } catch { self.error = error.localizedDescription }
        }
    }
}

struct TVAlbums: View {
    @Environment(TVModel.self) private var model
    let open: (TVPage) -> Void
    @State private var albums: [Album]?
    @State private var error: String?
    @State private var attempt = 0

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 28) {
                Text("Albums").tvTitle()
                if let error { TVStatus(message: error, retry: { attempt += 1 }) }
                else if let albums {
                    if albums.isEmpty { TVStatus(message: "There are no albums yet.") }
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 26), count: 4), spacing: 26) {
                        ForEach(albums) { album in
                            TVButton(action: { open(.album(album)) }) {
                                TVCoverCard(photoID: album.cover_photo_id, title: album.name)
                            }
                        }
                    }
                } else {
                    TVStatus(message: "Loading albums…", loading: true)
                }
            }
            .padding(20)
        }
        .task(id: attempt) {
            error = nil
            do {
                let response: AlbumsResponse = try await model.get("albums")
                try Task.checkCancellation()
                albums = response.albums.filter { $0.id != nil }
            } catch {
                if !Task.isCancelled { self.error = error.localizedDescription }
            }
        }
    }
}

struct TVCoverCard: View {
    @Environment(\.tvColors) private var colors
    let photoID: String?
    let title: String
    var symbol = "photo"
    var selected = false

    var body: some View {
        TVImage(id: photoID, symbol: symbol)
            .aspectRatio(4 / 3, contentMode: .fit)
            .overlay(alignment: .bottomLeading) {
                Text(title).tvTitle(33).lineLimit(2).foregroundStyle(.white)
                    .padding(17).frame(maxWidth: .infinity, alignment: .leading)
                    .background(.black.opacity(0.75))
            }
            .overlay(alignment: .topTrailing) {
                if selected {
                    Image(systemName: "checkmark.circle.fill")
                        .font(.system(size: 33)).foregroundStyle(colors.accent)
                        .padding(14).accessibilityHidden(true)
                }
            }
            .clipShape(.rect(cornerRadius: 12))
    }
}

struct TVPeople: View {
    @Environment(TVModel.self) private var model
    let open: (TVPage) -> Void
    @State private var people: [TVPerson] = []
    @State private var offset: Int? = 0
    @State private var error: String?
    @State private var loading = false

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 28) {
                HStack {
                    Text("People").tvTitle()
                    Spacer()
                    TVButton(action: { open(.together) }) { TVPill(title: "Together", icon: "person.2") }
                }
                if let error { TVStatus(message: error, retry: { self.error = nil }) }
                if people.isEmpty && offset == nil && error == nil {
                    TVStatus(message: "Named people will appear here.")
                }
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 26), count: 4), spacing: 26) {
                    ForEach(people) { person in
                        TVButton(action: { open(.person(person)) }) {
                            TVCoverCard(photoID: person.cover_photo_id, title: person.display_name, symbol: "person.crop.square")
                        }
                    }
                }
                if let offset, error == nil {
                    TVPageTail(cursor: offset, load: load)
                }
            }
            .padding(20)
        }
    }

    private func load(_ offset: Int) async {
        guard self.offset == offset, !loading else { return }
        loading = true
        defer { loading = false }
        do {
            let page: TVPeoplePage = try await model.get("ugreen/people", [URLQueryItem(name: "offset", value: String(offset))])
            try Task.checkCancellation()
            var existing = Set(people.map(\.id))
            people += page.albums.filter { existing.insert($0.id).inserted }
            self.offset = page.next_offset.flatMap { $0 > offset ? $0 : nil }
        } catch {
            if !Task.isCancelled { self.error = error.localizedDescription }
        }
    }
}

struct TVTogether: View {
    @Environment(TVModel.self) private var model
    @State private var people: [TVPerson]?
    @State private var selected: Set<String> = []
    @State private var offset: Int?
    @State private var error: String?
    @State private var loading = false
    @State private var attempt = 0

    var body: some View {
        VStack(alignment: .leading, spacing: 22) {
            Text("Together").tvTitle().padding(.horizontal, 20)
            if let error {
                TVStatus(message: error, retry: {
                    if people == nil { attempt += 1 } else { self.error = nil }
                })
            }
            if let people {
                ScrollView(.horizontal) {
                    LazyHStack(spacing: 22) {
                        ForEach(people) { person in
                            TVButton(action: {
                                if !selected.insert(person.id).inserted { selected.remove(person.id) }
                            }) {
                                TVCoverCard(photoID: person.cover_photo_id, title: person.display_name,
                                            symbol: "person.crop.square", selected: selected.contains(person.id))
                                    .frame(width: 210)
                            }
                            .accessibilityAddTraits(selected.contains(person.id) ? .isSelected : [])
                        }
                        if let offset, error == nil {
                            TVPageTail(cursor: offset, load: load)
                        }
                    }
                    .padding(20)
                }
                if selected.count >= 2 {
                    TVPhotoCollection(title: nil, source: .together(selected.sorted()))
                        .id(selected)
                } else {
                    TVStatus(message: people.count < 2 ? "Add names to at least two people to use Together."
                             : "Choose two or more people to see photos they share.")
                }
            } else if error == nil {
                TVStatus(message: "Loading people…", loading: true)
            }
            Spacer(minLength: 0)
        }
        .task(id: attempt) { await load(0) }
    }

    private func load(_ offset: Int) async {
        guard !loading, offset == 0 || offset == self.offset else { return }
        loading = true
        error = nil
        defer { loading = false }
        do {
            let page: TVPeoplePage = try await model.get("ugreen/people", [URLQueryItem(name: "offset", value: String(offset))])
            try Task.checkCancellation()
            let previous = offset == 0 ? [] : (people ?? [])
            var existing = Set(previous.map(\.id))
            people = previous + page.albums.filter { existing.insert($0.id).inserted }
            self.offset = page.next_offset.flatMap { $0 > offset ? $0 : nil }
        } catch {
            if !Task.isCancelled { self.error = error.localizedDescription }
        }
    }
}
