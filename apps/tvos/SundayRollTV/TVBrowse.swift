import SwiftUI

struct TVTimeline: View {
    @Environment(TVModel.self) private var model
    @State private var months: [TimelineBucket] = []
    @State private var cursor: String?
    @State private var years: [LibraryYear] = []
    @State private var year: Int?
    @State private var loading = true
    @State private var error: String?
    @State private var playback: TVPlayback?

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 30) {
                Text("Timeline").tvTitle()
                if !years.isEmpty {
                    ScrollView(.horizontal) {
                        HStack(spacing: 20) {
                            yearButton("Latest", nil)
                            ForEach(years) { item in yearButton(String(item.year), item.year) }
                        }
                        .padding(6)
                    }
                }
                if let error {
                    TVStatus(message: error, retry: {
                        if cursor == nil { Task { await load() } } else { self.error = nil }
                    })
                }
                if loading && months.isEmpty { TVStatus(message: "Loading timeline…", loading: true) }
                if months.isEmpty && !loading && error == nil { TVStatus(message: "There are no photos in this timeline.") }
                ForEach(months) { month in
                    Text(monthTitle(month.month)).tvTitle(49)
                    TVGrid(photos: month.photos) { index in
                        playback = TVPlayback(photos: month.photos, index: index)
                    }
                }
                if let cursor, error == nil {
                    TVPageTail(cursor: cursor) { await load(after: $0) }
                }
            }
            .padding(20)
        }
        .task(id: year) { await load() }
        .task {
            let response: LibraryYearsResponse? = try? await model.get("library/years")
            if !Task.isCancelled { years = response?.years ?? [] }
        }
        .fullScreenCover(item: $playback) { TVViewer(playback: $0) }
    }

    private func yearButton(_ title: String, _ value: Int?) -> some View {
        TVButton(action: { year = value }) { TVPill(title: title, selected: year == value) }
    }

    private func load(after pageCursor: String? = nil) async {
        if let pageCursor, loading || pageCursor != cursor { return }
        let chosen = year
        loading = true
        error = nil
        if pageCursor == nil { months = []; cursor = nil }
        defer { if chosen == year && !Task.isCancelled { loading = false } }
        var query = [URLQueryItem(name: "months", value: "3")]
        if let before = pageCursor ?? chosen.map({ "\($0 + 1)-01" }) {
            query.append(URLQueryItem(name: "before", value: before))
        }
        do {
            let response: TimelinePage = try await model.get("timeline", query)
            guard !Task.isCancelled, chosen == year else { return }
            let buckets = response.months.filter { month in chosen.map { month.month.hasPrefix(String($0)) } ?? true }
            months += buckets
            cursor = response.next_before.flatMap { value in
                value != pageCursor && (chosen.map { value.hasPrefix(String($0)) } ?? true) ? value : nil
            }
        } catch {
            if !Task.isCancelled && chosen == year { self.error = error.localizedDescription }
        }
    }

    private func monthTitle(_ value: String) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM"
        guard let date = formatter.date(from: value) else { return value }
        return date.formatted(.dateTime.month(.wide).year())
    }
}

struct TVSearch: View {
    @Environment(TVModel.self) private var model
    @State private var query = ""
    @State private var cursor: String?
    @State private var photos: [LibraryPhoto] = []
    @State private var loading = false
    @State private var error: String?
    @State private var attempt = 0
    @State private var playback: TVPlayback?

    private struct SearchPage: Decodable, Sendable {
        let results: [SearchHit]
        let next_cursor: String?
    }

    private struct SearchRequest: Equatable {
        var query: String
        var attempt: Int
    }

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 28) {
                Text("Search").tvTitle()
                TextField("People, places, or moments", text: $query)
                    .autocorrectionDisabled()
                    .accessibilityLabel("Search your library")
                if loading && photos.isEmpty { TVStatus(message: "Searching…", loading: true) }
                else if let error {
                    TVStatus(message: error, retry: {
                        if cursor == nil { attempt += 1 } else { self.error = nil }
                    })
                } else if photos.isEmpty && cursor == nil && !query.trimmingCharacters(in: .whitespaces).isEmpty {
                    TVStatus(message: "No photos or videos match.")
                }
                TVGrid(photos: photos) { index in playback = TVPlayback(photos: photos, index: index) }
                if let cursor, error == nil {
                    TVPageTail(cursor: cursor) { await search(after: $0) }
                }
            }
            .padding(20)
        }
        .task(id: SearchRequest(query: query, attempt: attempt)) { await search() }
        .fullScreenCover(item: $playback) { TVViewer(playback: $0) }
    }

    private func search(after pageCursor: String? = nil) async {
        if let pageCursor, loading || pageCursor != cursor { return }
        let requestQuery = query
        let text = requestQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        if pageCursor == nil { photos = []; cursor = nil }
        error = nil
        loading = !text.isEmpty
        guard !text.isEmpty else { return }
        defer { if query == requestQuery { loading = false } }
        do {
            if pageCursor == nil { try await Task.sleep(for: .milliseconds(350)) }
            let cursor = pageCursor ?? "0:0"
            let result: SearchPage = try await model.get("search", [
                URLQueryItem(name: "q", value: text),
                URLQueryItem(name: "mode", value: "quick"),
                URLQueryItem(name: "limit", value: "40"),
                URLQueryItem(name: "cursor", value: cursor),
            ])
            try Task.checkCancellation()
            guard query == requestQuery else { return }
            var seen = Set(photos.map(\.id))
            photos += result.results.map(\.asLibraryPhoto).filter { seen.insert($0.id).inserted }
            self.cursor = result.next_cursor == cursor ? nil : result.next_cursor
        } catch {
            if !Task.isCancelled && query == requestQuery { self.error = error.localizedDescription }
        }
    }
}
