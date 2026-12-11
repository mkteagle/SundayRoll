import Foundation

// MARK: - Media

enum MediaKind: String, Codable, Sendable {
    case photo
    case video

    init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = MediaKind(rawValue: raw) ?? .photo
    }
}

/// The `media` query parameter shared by /library/photos, /timeline and /search.
enum MediaFilter: String, CaseIterable, Identifiable, Sendable {
    case all
    case photo
    case video
    case livePhoto = "live_photo"

    var id: String { rawValue }
}

// MARK: - Library photo

/// One row of `/library/photos`, `/favorites` or `/timeline`.
///
/// The gallery endpoint returns no thumbnail URL — it hands back the catalog
/// row and the client addresses the bytes through `/photos/{id}/local`. That
/// keeps one signed URL shape for every variant (thumb, preview, clip,
/// original) instead of the backend guessing which one a screen wants.
struct LibraryPhoto: Codable, Identifiable, Hashable, Sendable {
    let photo_id: String
    let photo_title: String?
    let date_taken: String?
    let media_kind: MediaKind?
    let duration_seconds: Double?
    let flickr_url: String?
    /// Present on /timeline, absent on /library/photos.
    let thumb_url: String?
    /// A short-lived R2 URL for the published library thumbnail, when available.
    var thumbnail_url: String? = nil

    var id: String { photo_id }

    var isVideo: Bool { media_kind == .video }

    /// `photos.taken_at` is null for almost the whole library today, so the
    /// backend coalesces to `created_at` — meaning this is an upload date for
    /// most rows until the EXIF backfill lands. The UI treats it as the
    /// capture date regardless, which is what it will be.
    var takenAt: Date? {
        guard let date_taken else { return nil }
        return LibraryPhoto.parse(date_taken)
    }

    /// Day bucket key, in the device's calendar.
    var dayKey: String {
        guard let takenAt else { return "unknown" }
        return LibraryPhoto.dayKeyFormatter.string(from: takenAt)
    }

    var durationLabel: String? {
        guard let duration_seconds, duration_seconds > 0 else { return nil }
        let total = Int(duration_seconds.rounded())
        return String(format: "%d:%02d", total / 60, total % 60)
    }

    static func parse(_ value: String) -> Date? {
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = fractional.date(from: value) { return date }
        if let date = ISO8601DateFormatter().date(from: value) { return date }
        // Postgres hands back "2026-06-14 21:48:03.219+00" through str().
        for format in ["yyyy-MM-dd HH:mm:ssZZZZZ", "yyyy-MM-dd HH:mm:ss.SSSSSSZZZZZ",
                       "yyyy-MM-dd HH:mm:ss.SSSZZZZZ", "yyyy-MM-dd HH:mm:ss", "yyyy-MM-dd"] {
            let formatter = DateFormatter()
            formatter.locale = Locale(identifier: "en_US_POSIX")
            formatter.dateFormat = format
            if let date = formatter.date(from: value) { return date }
        }
        return nil
    }

    private static let dayKeyFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter
    }()
}

struct LibraryPage: Codable, Sendable {
    let photos: [LibraryPhoto]
    let next_cursor: String?
    var holiday: SeasonalHoliday? = nil
    var seasonal_year: Int? = nil
}

/// A day's worth of photos, the unit the mosaic is grouped by.
struct PhotoDay: Identifiable, Hashable, Sendable {
    let id: String
    let date: Date?
    var photos: [LibraryPhoto]

    /// "Sat 14 June". Never invented — this is only the date.
    var title: String {
        guard let date else { return "Undated" }
        let formatter = DateFormatter()
        formatter.setLocalizedDateFormatFromTemplate("EEE d MMMM")
        return formatter.string(from: date)
    }

    /// "Saturday, 14 June" — the longer form Home uses.
    var longTitle: String {
        guard let date else { return "Undated" }
        let formatter = DateFormatter()
        formatter.setLocalizedDateFormatFromTemplate("EEEE d MMMM")
        return formatter.string(from: date)
    }

    var countLabel: String {
        photos.count == 1 ? "1 photo" : "\(photos.count) photos"
    }

    /// Groups a flat page into day buckets, preserving the server's ordering.
    static func group(_ photos: [LibraryPhoto]) -> [PhotoDay] {
        var order: [String] = []
        var buckets: [String: [LibraryPhoto]] = [:]
        for photo in photos {
            let key = photo.dayKey
            if buckets[key] == nil {
                buckets[key] = []
                order.append(key)
            }
            buckets[key]?.append(photo)
        }
        return order.map { key in
            let items = buckets[key] ?? []
            return PhotoDay(id: key, date: items.first?.takenAt, photos: items)
        }
    }
}

// MARK: - Counts and years

struct LibraryCounts: Codable, Sendable {
    let total_files: Int
    let photos: Int
    let videos: Int
    let on_nas: Int
    let on_flickr: Int
    let indexed_photos: Int
    let pending_index: Int
    var live_photos: Int? = nil
}

struct LibraryYear: Codable, Identifiable, Sendable {
    let year: Int
    let count: Int
    var id: Int { year }
}

struct LibraryYearsResponse: Codable, Sendable {
    let years: [LibraryYear]
}

// MARK: - Timeline

struct TimelineBucket: Codable, Identifiable, Sendable {
    let month: String
    let count: Int
    let photos: [LibraryPhoto]
    var id: String { month }
}

struct TimelinePage: Codable, Sendable {
    let months: [TimelineBucket]
    let next_before: String?
}

// MARK: - Search

struct SearchHit: Codable, Identifiable, Hashable, Sendable {
    let photo_id: String
    let photo_title: String?
    let date_taken: String?
    let media_kind: MediaKind?
    let duration_seconds: Double?
    let flickr_url: String?
    let distance: Double?
    let match_type: String?
    let match_name: String?
    let match_cluster_id: String?
    let match_category: String?

    var id: String { photo_id + "|" + (match_cluster_id ?? match_type ?? "") }

    /// The prototype's mono badge over the top-left of a result tile.
    /// Distance is a cosine distance, so similarity is its complement.
    var matchPercent: Int? {
        guard let distance, match_type == "visual" else { return nil }
        let similarity = max(0, min(1, 1 - distance))
        return Int((similarity * 100).rounded())
    }

    var asLibraryPhoto: LibraryPhoto {
        LibraryPhoto(
            photo_id: photo_id, photo_title: photo_title, date_taken: date_taken,
            media_kind: media_kind, duration_seconds: duration_seconds,
            flickr_url: flickr_url,
            thumb_url: flickr_url?.hasPrefix("demo://") == true ? flickr_url : nil
        )
    }
}

struct SearchFacetSummary: Codable, Sendable {
    let media: String?
    let date_from: String?
    let date_to: String?
    let date_field: String?
    let cluster_id: String?
    let category: String?
    let album_id: String?
}

struct SearchResponse: Codable, Sendable {
    let results: [SearchHit]
    let query: String?
    let facets: SearchFacetSummary?
    let visual_pending: Bool?
}

// MARK: - Named clusters

struct NamedCluster: Codable, Identifiable, Hashable, Sendable {
    let id: String
    let category: String
    let label: String?
    let avatar: String?
}

struct NamedClustersResponse: Codable, Sendable {
    let clusters: [NamedCluster]
}

// MARK: - Albums

struct Album: Codable, Identifiable, Hashable, Sendable {
    let id: String?
    let name: String
    let slug: String?
    let description: String?
    let photo_count: Int
    let source: String?
    var cover_photo_id: String? = nil
    var cover_media_kind: MediaKind? = nil

    var concert: Concert? = nil
    var event_date: String? = nil

    var eventDate: String { event_date ?? concert?.date ?? "" }

    struct Concert: Codable, Hashable, Sendable {
        let date: String
    }

    var coverPhoto: LibraryPhoto? {
        cover_photo_id.map {
            LibraryPhoto(photo_id: $0, photo_title: nil, date_taken: nil, media_kind: cover_media_kind,
                         duration_seconds: nil, flickr_url: nil, thumb_url: nil)
        }
    }

    enum EventSection: String, CaseIterable {
        case weddings = "Weddings"
        case photoSessions = "Studio & Portrait Sessions"
        case concerts = "Concerts"
        case performances = "Performances"
        case comedy = "Comedy Shows"
        case theater = "Plays & Musicals"
        case seasonal = "Seasonal"
        case christmasCards = "Christmas Cards"
        case birthdays = "Birthdays"
    }

    var eventSection: EventSection? {
        if slug?.hasPrefix("photo-session-") == true { return .photoSessions }
        if slug?.hasPrefix("wedding-") == true { return .weddings }
        if name.range(of: #"\bwedding\b"#, options: [.regularExpression, .caseInsensitive]) != nil,
           name.range(of: #"\b(?:anniversary|planning|invitations?|gowns?|dresses|rings?|ideas|inspiration|showers?)\b"#,
                      options: [.regularExpression, .caseInsensitive]) == nil { return .weddings }
        guard concert != nil else { return nil }
        if name.range(of: #"\bstand[- ]up comedy\b"#, options: [.regularExpression, .caseInsensitive]) != nil { return .comedy }
        if slug?.hasPrefix("theater-") == true { return .theater }
        if name.range(of: #"\brecital\b|^(?:madison\s+)?singers\b"#,
                      options: [.regularExpression, .caseInsensitive]) != nil { return .performances }
        return .concerts
    }

    var isProfessionalCollection: Bool { slug == "professional-photos" }

    /// The path segment `/albums/{reference}/photos` accepts: id or slug.
    var reference: String? { id ?? slug }
}

enum SeasonalHoliday: String, CaseIterable, Codable, Identifiable, Sendable {
    case christmas
    case christmasCards = "christmas-cards"
    case halloween
    case newYears = "new-years"
    case valentinesDay = "valentines-day"
    case easter

    var id: String { rawValue }

    var title: String {
        switch self {
        case .christmas: "Christmas"
        case .christmasCards: "Christmas Cards"
        case .halloween: "Halloween"
        case .newYears: "New Year’s"
        case .valentinesDay: "Valentine’s Day"
        case .easter: "Easter"
        }
    }

    func collectionTitle(year: Int) -> String {
        year == 0 ? "Undated Christmas Cards" : "\(title) \(year)"
    }
}

struct SeasonalCollection: Decodable, Identifiable, Sendable {
    let year: Int
    let count: Int
    let cover_photo_id: String
    let cover_media_kind: MediaKind?
    let thumbnail_url: String?

    var id: Int { year }

    var coverPhoto: LibraryPhoto {
        let isDemo = thumbnail_url?.hasPrefix("demo://") == true
        return LibraryPhoto(photo_id: cover_photo_id, photo_title: nil, date_taken: nil,
                            media_kind: cover_media_kind, duration_seconds: nil, flickr_url: nil,
                            thumb_url: isDemo ? thumbnail_url : nil, thumbnail_url: isDemo ? nil : thumbnail_url)
    }
}

struct SeasonalCollectionsResponse: Decodable, Sendable {
    let holiday: SeasonalHoliday
    let collections: [SeasonalCollection]
}

enum LibraryCategoryGroup: String, Sendable {
    case scenes
    case objects
    case animals
}

struct LibraryCategory: Decodable, Identifiable, Sendable {
    let source_label: String
    let name: String
    let cover_photo_id: String

    var id: String { source_label }

    var coverPhoto: LibraryPhoto {
        LibraryPhoto(photo_id: cover_photo_id, photo_title: nil, date_taken: nil, media_kind: .photo,
                     duration_seconds: nil, flickr_url: nil, thumb_url: nil)
    }
}

struct LibraryCategoriesResponse: Decodable, Sendable {
    let categories: [LibraryCategory]
}

struct LibraryEvent: Decodable, Identifiable {
    let event_key: String
    let name: String
    let custom_name: String?
    let photos: [LibraryPhoto]

    var id: String { event_key }
    var title: String { custom_name ?? name }
}

struct LibraryEventsPage: Decodable {
    let events: [LibraryEvent]
    let count: Int
}

struct AlbumsResponse: Codable, Sendable {
    let albums: [Album]
}

struct AlbumAddResponse: Codable, Sendable {
    let album_id: String
    let added: Int
}

// MARK: - Favorites

struct FavoriteCount: Codable, Sendable {
    let count: Int
}

struct FavoriteToggleResponse: Codable, Sendable {
    let photo_id: String
    let favorited: Bool
}

// MARK: - Shares

struct ShareSummary: Codable, Identifiable, Sendable {
    let id: String
    let album_name: String?
    let url: String?
    let expires_at: String?
}

struct SharesResponse: Codable, Sendable {
    let shares: [ShareSummary]
}

// Shared by the iPhone, iPad, and Apple TV Categories screens.
enum LibraryBrowseSection: String, CaseIterable, Identifiable {
    case events, peopleAndPets, places, photosAndVideos, things

    var id: String { rawValue }

    var title: String {
        switch self {
        case .events: "Events"
        case .peopleAndPets: "People & pets"
        case .places: "Places"
        case .photosAndVideos: "Photos & videos"
        case .things: "Things"
        }
    }

    var detail: String {
        switch self {
        case .events: "Weddings, concerts, celebrations, and holidays"
        case .peopleAndPets: "Familiar faces and favorite animals"
        case .places: "Locations and landmarks"
        case .photosAndVideos: "Favorites, videos, Live Photos, and professional photos"
        case .things: "Objects, vehicles, and colors"
        }
    }

    var icon: String {
        switch self {
        case .events: "calendar"
        case .peopleAndPets: "person.2"
        case .places: "mappin.and.ellipse"
        case .photosAndVideos: "photo.on.rectangle"
        case .things: "car"
        }
    }

    var destinations: [LibraryBrowseDestination] {
        switch self {
        case .events: []
        case .peopleAndPets: [.people, .animals, .together]
        case .places: [.locations, .landmarks]
        case .photosAndVideos: [.favorites, .videos, .livePhotos, .professional]
        case .things: [.objects, .vehicles, .colors]
        }
    }

    static let featuredEvents: [Album.EventSection] = [.concerts, .birthdays, .christmasCards]

    func cover(in categories: [LibraryCategory]) -> LibraryPhoto? {
        let allowed: Set<String>
        switch self {
        case .places:
            allowed = ["Mountains", "Sunrise and sunset", "Forest", "Desert", "Beach", "Waterfall", "Grassland", "Snow", "Sky"]
        case .things:
            allowed = ["Cars", "Bicycles", "Food", "Airplanes", "Trains", "Motorcycles", "Buses"]
        default:
            return nil
        }
        return categories.first { allowed.contains($0.name) }?.coverPhoto
    }
}

enum LibraryBrowseDestination: String, Identifiable {
    case people = "People"
    case animals = "Pets and animals"
    case together = "People together"
    case locations = "Locations"
    case landmarks = "Landmarks"
    case favorites = "Favorites"
    case videos = "Videos"
    case livePhotos = "Live Photos"
    case professional = "Professional Photos"
    case objects = "Objects"
    case vehicles = "Vehicles"
    case colors = "Colors"

    var id: String { rawValue }
}

enum LibraryColorSwatch: String, CaseIterable, Identifiable {
    case ember = "c04b2a"
    case amber = "d59851"
    case forest = "495645"
    case dusk = "3f5f7a"
    case bone = "e4ded0"
    case black = "1d1f1c"

    var id: String { rawValue }

    var title: String {
        switch self {
        case .ember: "Ember red"
        case .amber: "Amber"
        case .forest: "Forest"
        case .dusk: "Dusk blue"
        case .bone: "Bone"
        case .black: "Near black"
        }
    }
}

struct LibraryBirthday: Decodable, Identifiable, Hashable, Sendable {
    let id: String
    let title: String?
    let display_name: String?
    let event_date: String
    let cover_photo_id: String?
    let cover_media_kind: MediaKind?

    var name: String { title ?? display_name.map { "\($0)’s birthday" } ?? "Birthday" }

    var coverPhoto: LibraryPhoto? {
        cover_photo_id.map {
            LibraryPhoto(photo_id: $0, photo_title: name, date_taken: event_date,
                         media_kind: cover_media_kind, duration_seconds: nil, flickr_url: nil, thumb_url: nil)
        }
    }
}

struct LibraryBirthdaysPage: Decodable, Sendable {
    let events: [LibraryBirthday]
    let next_offset: Int?
}

struct LibraryPeopleCoverPage: Decodable, Sendable {
    struct Person: Decodable, Sendable {
        let cover_photo_id: String?
        let cover_media_kind: MediaKind?

        var coverPhoto: LibraryPhoto? {
            cover_photo_id.map {
                LibraryPhoto(photo_id: $0, photo_title: nil, date_taken: nil,
                             media_kind: cover_media_kind, duration_seconds: nil, flickr_url: nil, thumb_url: nil)
            }
        }
    }

    let albums: [Person]
}

struct LibraryLocationsPage: Decodable, Sendable {
    struct Location: Decodable, Identifiable, Sendable {
        let name: String
        let photos: [LibraryPhoto]
        let place: String?

        private enum CodingKeys: String, CodingKey {
            case name, photos
            case place = "id"
        }

        var id: String { place ?? name }
    }

    let locations: [Location]
    let next_offset: Int?
}
