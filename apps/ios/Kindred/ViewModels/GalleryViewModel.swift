import Foundation
import SwiftUI

/// The paged catalog behind the Library mosaic, Videos and Favorites.
///
/// Paging is keyset (`next_cursor`), not offset, so scrolling deep costs the
/// same as the first page. Days are recomputed from the flat list each time a
/// page lands rather than being merged incrementally — a day can straddle a
/// page boundary, and re-grouping is cheap next to the fetch.
@Observable
@MainActor
final class GalleryViewModel {

    enum Source: Equatable {
        case library
        case favorites
        /// Everything matching one cluster, answered by /search with facets.
        case cluster(id: String, category: String)
        case album(id: String)
        case category(label: String)
        case seasonal(holiday: SeasonalHoliday, year: Int)
        case collection([LibraryPhoto])
        case birthday(String)
        case color(LibraryColorSwatch)
        case location(String)
    }

    var source: Source = .library
    var media: MediaFilter = .all
    var professional = false
    var minDuration: Double?
    var includeLivePhotos = true
    var personClusterIDs: Set<String> = []
    var dateFrom: String?
    var dateTo: String?

    private(set) var photos: [LibraryPhoto] = []
    private(set) var days: [PhotoDay] = []
    private(set) var isLoading = false
    private(set) var isLoadingMore = false
    private(set) var hasMore = true
    var error: String?

    private(set) var cursor: String?
    private var loadToken = UUID()

    // MARK: - Selection

    var isSelecting = false
    var selection: Set<String> = []

    var selectionTitle: String {
        selection.count == 1 ? "1 selected" : "\(selection.count) selected"
    }

    func toggleSelection(_ photo: LibraryPhoto) {
        if selection.contains(photo.photo_id) {
            selection.remove(photo.photo_id)
        } else {
            selection.insert(photo.photo_id)
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
        }
    }

    func beginSelecting(with photo: LibraryPhoto? = nil) {
        guard !isSelecting else { return }
        isSelecting = true
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        if let photo { selection.insert(photo.photo_id) }
    }

    func endSelecting() {
        isSelecting = false
        selection.removeAll()
    }

    func selectAll() {
        selection = Set(photos.map(\.photo_id))
    }

    /// Long-press a day header takes the whole day.
    func selectDay(_ day: PhotoDay) {
        beginSelecting()
        selection.formUnion(day.photos.map(\.photo_id))
    }

    func addToSelection(_ ids: Set<String>) {
        selection.formUnion(ids)
    }

    var selectedPhotos: [LibraryPhoto] {
        photos.filter { selection.contains($0.photo_id) }
    }

    // MARK: - Loading

    func reload() async {
        cursor = nil
        hasMore = true
        isLoading = true
        isLoadingMore = false
        error = nil
        photos = []
        days = []
        let token = UUID()
        loadToken = token
        await fetchPage(replacing: true, token: token)
        if loadToken == token { isLoading = false }
    }

    func loadMoreIfNeeded(currentItem: LibraryPhoto) async {
        guard hasMore, !isLoadingMore, !isLoading else { return }
        // Start the next page a screenful early.
        guard let index = photos.firstIndex(of: currentItem),
              index >= photos.count - 12 else { return }
        await loadMore()
    }

    func loadMore() async {
        guard cursor != nil, !isLoadingMore, !isLoading else { return }
        isLoadingMore = true
        let token = UUID()
        loadToken = token
        await fetchPage(replacing: false, token: token)
        if loadToken == token { isLoadingMore = false }
    }

    private func fetchPage(replacing: Bool, token: UUID) async {
        do {
            let page = try await requestPage()
            guard loadToken == token, !Task.isCancelled else { return }
            var seen = Set(replacing ? [] : photos.map(\.id))
            let unique = page.photos.filter { seen.insert($0.id).inserted }
            photos = replacing ? unique : photos + unique
            days = PhotoDay.group(photos)
            cursor = page.next_cursor
            hasMore = page.next_cursor != nil
            error = nil
        } catch {
            guard loadToken == token, !Task.isCancelled else { return }
            self.error = error.localizedDescription
            hasMore = false
        }
    }

    private func requestPage() async throws -> LibraryPage {
        // App Review signs in to a bundled, offline library. Without this the
        // reviewer sees an empty mosaic on every screen.
        if DemoDataProvider.shared.isActive {
            switch source {
            case .cluster(let id, let category):
                return DemoDataProvider.shared.clusterPage(clusterID: id, category: category)
            case .favorites:
                return DemoDataProvider.shared.favoritesPage(media: media)
            case .album(let id):
                return DemoDataProvider.shared.albumPage(id: id, media: media, professional: professional)
            case .seasonal(let holiday, let year):
                return DemoDataProvider.shared.seasonalPage(holiday: holiday, year: year, media: media)
            case .collection(let photos):
                return LibraryPage(photos: photos, next_cursor: nil)
            case .birthday, .color, .location:
                return LibraryPage(photos: [], next_cursor: nil)
            default:
                let page = DemoDataProvider.shared.libraryPage(media: media)
                guard dateFrom != nil || dateTo != nil else { return page }
                let matches = page.photos.filter { photo in
                    guard let date = photo.date_taken, date.count >= 10 else { return false }
                    let day = String(date.prefix(10))
                    return (dateFrom.map { $0 <= day } ?? true) && (dateTo.map { day <= $0 } ?? true)
                }
                return LibraryPage(photos: matches, next_cursor: nil)
            }
        }

        switch source {
        case .library:
            return try await APIClient.shared.libraryPhotos(
                media: media, cursor: cursor,
                dateFrom: dateFrom, dateTo: dateTo, minDuration: minDuration,
                includeLivePhotos: includeLivePhotos, personClusterIDs: personClusterIDs
            )
        case .location(let place):
            let page = try await APIClient.shared.libraryLocations(offset: cursor.flatMap(Int.init) ?? 0, place: place)
            return LibraryPage(photos: page.locations.first?.photos ?? [], next_cursor: page.next_offset.map(String.init))
        case .birthday(let id):
            return try await APIClient.shared.libraryBirthdayPhotos(id: id, cursor: cursor)
        case .color(let color):
            return LibraryPage(photos: try await APIClient.shared.libraryColorPhotos(color), next_cursor: nil)
        case .favorites:
            return try await APIClient.shared.favorites(media: media, cursor: cursor)
        case .cluster(let id, let category):
            // /search answers facet-only browses, but has no cursor of its own —
            // it is limit-bounded. One page is all a person's grid asks for.
            // TODO: a keyset-paged /clusters/{category}/{id}/photos would let
            // this scroll past its first 200 the way the library mosaic does.
            let response = try await APIClient.shared.searchLibrary(
                media: media, clusterID: id, category: category, limit: 200
            )
            return LibraryPage(
                photos: response.results.map(\.asLibraryPhoto), next_cursor: nil
            )
        case .collection(let photos):
            return LibraryPage(photos: photos, next_cursor: nil)
        case .category(let label):
            return try await APIClient.shared.libraryCategoryPhotos(label: label, cursor: cursor)
        case .album(let id):
            return try await APIClient.shared.libraryPhotos(media: media, cursor: cursor, albumID: id, professional: professional)
        case .seasonal(let holiday, let year):
            return try await APIClient.shared.libraryPhotos(media: media, cursor: cursor, seasonal: (holiday, year))
        }
    }

    // MARK: - Actions on the selection

    func favoriteSelection() async {
        let ids = Array(selection)
        for id in ids {
            try? await APIClient.shared.setFavorite(photoID: id, favorited: true)
        }
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        endSelecting()
    }

    func addSelection(toAlbum reference: String) async {
        do {
            _ = try await APIClient.shared.addPhotosToAlbum(
                reference: reference, photoIDs: Array(selection)
            )
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            endSelecting()
        } catch {
            self.error = error.localizedDescription
        }
    }
}
