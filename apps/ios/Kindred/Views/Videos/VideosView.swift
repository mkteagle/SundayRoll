import SwiftUI

/// Standalone videos and Live Photo motion use the same player and filters.
struct VideosView<Header: View>: View {
    var live = false
    var onSwitch: () -> Void = {}
    @ViewBuilder var header: Header

    enum Filter: String, CaseIterable, Identifiable {
        case all = "All"
        case thisYear = "This year"
        case overAMinute = "Over a minute"
        var id: String { rawValue }
    }

    private struct Query: Equatable {
        let filter: Filter
        let people: Set<String>
    }

    @State private var filter: Filter = .all
    @State private var people: Set<String> = []
    @State private var showPeople = false
    @State private var gallery = GalleryViewModel()
    @State private var clipCount: Int?
    @State private var scrollOffset: CGFloat = 0
    @State private var playing: LibraryPhoto?
    @Environment(\.horizontalSizeClass) private var widthClass

    private var title: String { live ? "Live Photos" : "Videos" }
    private var query: Query { Query(filter: filter, people: people) }
    private var expanded: Bool { KindredTabletLayout.isExpanded(widthClass) }

    var body: some View {
        ScrollView(showsIndicators: false) {
            LazyVStack(alignment: .leading, spacing: 0) {
                Color.clear.frame(height: 0).readsScrollOffset(in: "videos")

                CollapsingTitleHeader(
                    title: title,
                    subtitle: clipCount.map { "\($0.formatted()) \(live ? "Live Photos" : "videos")" },
                    offset: scrollOffset
                )
                header
                    .padding(.bottom, 12)

                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 16) {
                        switchGallery
                        filterPeople
                    }
                    VStack(alignment: .leading, spacing: 2) {
                        switchGallery
                        filterPeople
                    }
                }
                .padding(.horizontal, expanded ? KindredTabletLayout.gutter : 16)
                KindredChipRow(
                    items: live ? [.all, .thisYear] : Filter.allCases,
                    label: { $0.rawValue }, selection: $filter
                )
                .padding(.bottom, 14)

                if gallery.isLoading {
                    ProgressView()
                        .tint(KindredTheme.accent)
                        .frame(maxWidth: .infinity)
                        .padding(.top, 40)
                } else {
                    if !gallery.photos.isEmpty {
                        posterStack
                    } else if gallery.error == nil {
                        emptyState
                    }

                    if gallery.error != nil {
                        VStack(spacing: 8) {
                            Text("Couldn’t load \(title.lowercased()).")
                            Button("Try again") {
                                Task {
                                    if gallery.cursor != nil { await gallery.loadMore() }
                                    else { await load(query) }
                                }
                            }
                        }
                        .frame(maxWidth: .infinity)
                        .padding(24)
                    } else if gallery.hasMore, let cursor = gallery.cursor {
                        ProgressView()
                            .tint(KindredTheme.accent)
                            .frame(maxWidth: .infinity)
                            .padding(24)
                            .task(id: cursor) { await gallery.loadMore() }
                    }
                }

                Color.clear.frame(height: 100)
            }
        }
        .coordinateSpace(name: "videos")
        .onPreferenceChange(ScrollOffsetKey.self) { scrollOffset = $0 }
        .fullScreenCover(item: $playing) { video in
            VideoPlayerView(video: video)
        }
        .sheet(isPresented: $showPeople) { MotionPeoplePicker(selection: $people) }
        .task(id: query) { await load(query) }
        .task { await loadCount() }
        .refreshable {
            async let count: () = loadCount()
            await load(query)
            await count
        }
    }

    private var switchGallery: some View {
        Button(action: onSwitch) {
            Label(live ? "Browse Videos" : "Browse Live Photos", systemImage: live ? "play" : "livephoto")
                .frame(minHeight: 44)
        }
        .accessibilityIdentifier("motion.switchGallery")
    }

    private var filterPeople: some View {
        Button { showPeople = true } label: {
            Label(people.isEmpty ? "Filter by people" : "People (\(people.count))", systemImage: "person.2")
                .frame(minHeight: 44)
        }
        .accessibilityIdentifier("motion.filterPeople")
    }

    // MARK: - Layout

    private var posterStack: some View {
        LazyVStack(spacing: 10) {
            if let hero = gallery.photos.first {
                playCard(hero, hero: true)
            }

            let rest = Array(gallery.photos.dropFirst())
            ForEach(Array(stride(from: 0, to: rest.count, by: 2)), id: \.self) { start in
                HStack(spacing: 10) {
                    playCard(rest[start])
                    if start + 1 < rest.count { playCard(rest[start + 1]) }
                    else { Color.clear }
                }
            }
        }
        .padding(.horizontal, expanded ? KindredTabletLayout.gutter : 16)
    }

    private func playCard(_ entry: LibraryPhoto, hero: Bool = false) -> some View {
        Button { playing = entry } label: {
            posterCard(
                entry, height: hero ? (expanded ? 290 : 168) : (expanded ? 184 : 108),
                titleSize: hero ? (expanded ? 20 : 15) : (expanded ? 16 : 12),
                showsPlayChip: hero
            )
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("motion.item.\(entry.id)")
    }

    private func posterCard(
        _ video: LibraryPhoto, height: CGFloat, titleSize: CGFloat, showsPlayChip: Bool
    ) -> some View {
        ZStack(alignment: .bottom) {
            KindredThumbnail(photo: video, variant: .thumb)
                .frame(maxWidth: .infinity)
                .frame(height: height)

            KindredTheme.posterScrim
                .frame(height: height)

            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(video.photo_title ?? "Untitled")
                    .font(.body(titleSize, weight: .semibold, relativeTo: .subheadline))
                    .foregroundStyle(.white)
                    .lineLimit(1)
                Spacer(minLength: 4)
                if let duration = video.durationLabel {
                    Text(duration)
                        .font(.mono(height > 130 ? 10 : 9))
                        .foregroundStyle(.white.opacity(0.9))
                }
            }
            .padding(.horizontal, height > 130 ? 12 : 9)
            .padding(.bottom, height > 130 ? 10 : 8)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .frame(height: height)
        .overlay(alignment: .topLeading) {
            if showsPlayChip {
                Image(systemName: "play.fill")
                    .font(.system(size: 13))
                    .foregroundStyle(.white)
                    .frame(width: 34, height: 34)
                    .background(Color(hex: 0x0C0E0C, alpha: 0.55), in: Circle())
                    .padding(10)
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: KindredTheme.radiusSM))
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityLabel(
            [video.photo_title ?? (live ? "Live Photo" : "Video"), video.durationLabel]
                .compactMap { $0 }.joined(separator: ", ")
        )
        .accessibilityHint(live ? "Plays the motion in the Live Photo" : "Plays the video")
    }

    private var emptyState: some View {
        VStack(spacing: 8) {
            Text(query == Query(filter: .all, people: []) ? "No \(title.lowercased()) yet." : "No items match these filters.")
                .font(.kindredH3)
                .foregroundStyle(KindredTheme.ink)
            if filter != .all || !people.isEmpty {
                Button("Clear filters") {
                    filter = .all
                    people = []
                }
                .font(.kindredBody)
            } else {
                Text(live ? "Live Photos with identified motion will appear here."
                     : "Standalone videos will appear here.")
                    .font(.kindredBody)
                    .foregroundStyle(KindredTheme.inkBody)
                    .multilineTextAlignment(.center)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 40)
        .padding(.top, 60)
    }

    // MARK: - Data

    private func load(_ query: Query) async {
        gallery.source = .library
        gallery.media = live ? .livePhoto : .video
        gallery.minDuration = query.filter == .overAMinute ? 60 : nil
        gallery.dateFrom = query.filter == .thisYear ? Self.startOfYear : nil
        gallery.personClusterIDs = query.people
        await gallery.reload()
    }

    private func loadCount() async {
        let counts = DemoDataProvider.shared.isActive
            ? DemoDataProvider.shared.counts() : try? await APIClient.shared.libraryCounts()
        guard !Task.isCancelled else { return }
        clipCount = live ? counts?.live_photos : counts?.videos
    }

    private static var startOfYear: String {
        let year = Calendar.current.component(.year, from: Date())
        return String(format: "%04d-01-01", year)
    }
}


private struct MotionPeoplePicker: View {
    @Binding var selection: Set<String>
    @Environment(\.dismiss) private var dismiss
    @State private var draft: Set<String> = []
    @State private var people: [NamedCluster] = []
    @State private var search = ""
    @State private var loading = true
    @State private var failed = false

    var body: some View {
        NavigationStack {
            List {
                if loading {
                    ProgressView()
                } else if failed {
                    Button("Couldn’t load people. Try again") { Task { await load() } }
                } else {
                    let matches = people.filter { person in
                        search.isEmpty || person.label?.localizedCaseInsensitiveContains(search) == true
                    }
                    if matches.isEmpty {
                        Text(search.isEmpty ? "No named people yet." : "No matching names.")
                    }
                    ForEach(matches) { person in
                        Button {
                            if !draft.insert(person.id).inserted { draft.remove(person.id) }
                        } label: {
                            HStack {
                                Text(person.label ?? "")
                                Spacer()
                                if draft.contains(person.id) { Image(systemName: "checkmark") }
                            }
                        }
                        .accessibilityAddTraits(draft.contains(person.id) ? .isSelected : [])
                        .accessibilityIdentifier("motion.person.\(person.id)")
                    }
                }
            }
            .navigationTitle("Filter by people")
            .searchable(text: $search, prompt: "Search names")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Apply") {
                        selection = draft
                        dismiss()
                    }
                }
            }
        }
        .task {
            draft = selection
            await load()
        }
    }

    private func load() async {
        loading = true
        failed = false
        defer { loading = false }
        guard !DemoDataProvider.shared.isActive else { return }
        do {
            people = try await APIClient.shared.namedClusters()
                .filter { !($0.label ?? "").isEmpty }
                .sorted { ($0.label ?? "").localizedStandardCompare($1.label ?? "") == .orderedAscending }
        } catch {
            failed = !Task.isCancelled
        }
    }
}
