import Foundation

/// Demo mode's answers to the catalog endpoints the redesigned screens read.
///
/// App Review signs in to a bundled, offline library, so every new screen has
/// to have a demo path or it shows an empty state to the reviewer. The bundled
/// timeline JSON is the source: it already carries ids, titles and dates, and
/// its `demo://` URLs are rendered by `DemoThumbnailView`.
extension DemoDataProvider {

    /// The whole demo library as one page. Demo data is small enough that
    /// paging it would only add a cursor with nothing behind it.
    func libraryPage(media: MediaFilter = .all) -> LibraryPage {
        let photos = getTimeline().months
            .flatMap(\.photos)
            .map { photo in
                LibraryPhoto(
                    photo_id: photo.photo_id,
                    photo_title: photo.photo_title,
                    date_taken: photo.date_taken,
                    media_kind: .photo,
                    duration_seconds: nil,
                    flickr_url: photo.flickr_url,
                    thumb_url: photo.thumb_url
                )
            }
        // The bundled library is stills only, so a video filter is genuinely empty.
        let filtered = media == .video ? [] : photos
        return LibraryPage(photos: filtered, next_cursor: nil)
    }

    private var demoAlbumPhotos: [String: [String]] {
        ["demo-camping": ["demo_tp01", "demo_tp07", "demo_tp08", "demo_tp11"],
         "demo-at-home": ["demo_tp03", "demo_tp05", "demo_tp06", "demo_tp10"],
         "demo-wedding": ["demo_tp05", "demo_tp06"],
         "demo-professional": ["demo_tp05", "demo_tp07", "demo_tp08"]]
    }

    var homeAlbums: [Album] {
        [("demo-camping", "Camping"), ("demo-at-home", "At home")].map { id, name in
            Album(id: id, name: name, slug: nil, description: nil,
                  photo_count: demoAlbumPhotos[id, default: []].count, source: "demo")
        }
    }

    var discoveryAlbums: [Album] {
        [
            Album(id: "demo-wedding", name: "Alex & Sam’s Wedding", slug: "wedding-demo",
                  description: nil, photo_count: 2, source: "demo"),
            Album(id: "demo-professional", name: "Professional Photos", slug: "professional-photos",
                  description: nil, photo_count: 3, source: "demo")
        ]
    }

    func albumPage(id: String, media: MediaFilter = .all, professional: Bool = false) -> LibraryPage {
        let albumIDs = Set(demoAlbumPhotos[id, default: []])
        let ids = professional ? albumIDs.intersection(demoAlbumPhotos["demo-professional", default: []]) : albumIDs
        return LibraryPage(photos: libraryPage(media: media).photos.filter { ids.contains($0.id) }, next_cursor: nil)
    }

    func seasonalCollections(holiday: SeasonalHoliday) -> [SeasonalCollection] {
        seasonalPhotosByYear(holiday: holiday).sorted { $0.key > $1.key }.compactMap { year, photos in
            guard let cover = photos.first else { return nil }
            return SeasonalCollection(year: year, count: photos.count, cover_photo_id: cover.id,
                                      cover_media_kind: cover.media_kind, thumbnail_url: cover.thumb_url)
        }
    }

    func seasonalPage(holiday: SeasonalHoliday, year: Int, media: MediaFilter) -> LibraryPage {
        let photos = seasonalPhotosByYear(holiday: holiday, media: media)[year, default: []]
        return LibraryPage(photos: photos, next_cursor: nil, holiday: holiday, seasonal_year: year)
    }

    private func seasonalPhotosByYear(holiday: SeasonalHoliday, media: MediaFilter = .all) -> [Int: [LibraryPhoto]] {
        libraryPage(media: media).photos.reduce(into: [:]) { years, photo in
            guard photo.photo_title?.localizedCaseInsensitiveContains(holiday.title) == true,
                  holiday != .christmas || photo.photo_title?.localizedCaseInsensitiveContains(SeasonalHoliday.christmasCards.title) != true,
                  let captured = photo.date_taken, let year = Int(captured.prefix(4)) else { return }
            years[year, default: []].append(photo)
        }
    }

    func favoritesPage(media: MediaFilter = .all) -> LibraryPage {
        let choices = ["demo_tp05", "demo_tp06", "demo_tp02", "demo_tp07"]
        let photos = libraryPage(media: media).photos
        let featured = choices.compactMap { id in photos.first { $0.id == id } }
        let otherFavorites = photos.filter { !choices.contains($0.id) && favoriteOverrides[$0.id] == true }
        return LibraryPage(photos: featured.filter { favoriteOverrides[$0.id] != false } + otherFavorites,
                           next_cursor: nil)
    }

    func searchHits(query: String) -> [SearchHit] {
        search(query: query).map { result in
            SearchHit(
                photo_id: result.photo_id,
                photo_title: result.photo_title,
                date_taken: nil,
                media_kind: .photo,
                duration_seconds: nil,
                flickr_url: result.thumb_url ?? result.photo_url,
                distance: Double(result.distance),
                match_type: result.match_type,
                match_name: result.match_name,
                match_cluster_id: result.match_cluster_id,
                match_category: result.match_category
            )
        }
    }

    /// Photos for one cluster, from the bundled detail files.
    func clusterPage(clusterID: String, category: String) -> LibraryPage {
        let detail = getClusterDetail(category: category, clusterId: clusterID)
        let photos = detail.items.map { detection in
            LibraryPhoto(
                photo_id: detection.photo_id,
                photo_title: detection.photo_title,
                date_taken: nil,
                media_kind: .photo,
                duration_seconds: nil,
                flickr_url: detection.flickr_url,
                thumb_url: detection.thumb_url ?? detection.photo_url
            )
        }
        return LibraryPage(photos: photos, next_cursor: nil)
    }

    func counts() -> LibraryCounts {
        let photos = getTimeline().months.reduce(0) { $0 + $1.photos.count }
        return LibraryCounts(
            total_files: photos, photos: photos, videos: 0,
            on_nas: photos, on_flickr: photos,
            indexed_photos: photos, pending_index: 0
        )
    }
}
