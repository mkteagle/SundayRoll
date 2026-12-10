import SwiftUI

struct HomeView: View {
    var isActive = true
    var onNavigateToTab: ((Int) -> Void)? = nil

    @State private var favorites: [LibraryPhoto]?
    @State private var albums: [Album]?
    @State private var favoritesFailed = false
    @State private var albumsFailed = false
    @State private var inboxVM = InboxViewModel()
    @ObservedObject private var readState = NotificationReadState.shared
    @State private var showInbox = false
    @State private var viewing: LibraryPhoto?
    @State private var favoritesRequest = UUID()
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    @Environment(\.horizontalSizeClass) private var horizontalSizeClass

    private var isWide: Bool { KindredTabletLayout.isExpanded(horizontalSizeClass) }
    private var columns: [GridItem] {
        Array(repeating: GridItem(.flexible(), spacing: isWide ? 16 : 6), count: 2)
    }
    private var contentWidth: CGFloat { isWide ? KindredTabletLayout.canvasWidth : 560 }
    private var gutter: CGFloat { isWide ? KindredTabletLayout.gutter : KindredTheme.gutter }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: isWide ? 32 : 29) {
                    favoritesSection
                    albumsSection
                }
                .padding(.horizontal, gutter)
                .padding(.top, isWide ? 17 : 7)
                .padding(.bottom, 28)
                .frame(maxWidth: contentWidth)
                .frame(maxWidth: .infinity)
                .safeAreaInset(edge: .top, spacing: 0) {
                    KindredAppBar(
                        unreadCount: inboxVM.unreadCount(readState: readState),
                        horizontalInset: gutter,
                        onAction: { showInbox = true }
                    )
                    .frame(maxWidth: contentWidth)
                    .frame(maxWidth: .infinity)
                    .background(KindredTheme.bg)
                }
            }
            .scrollIndicators(.hidden)
            .accessibilityIdentifier("home.scrollView")
            .kindredPaperBackground()
            .toolbar(.hidden, for: .navigationBar)
            .fullScreenCover(item: $viewing, onDismiss: {
                Task { await loadFavorites() }
            }) { photo in
                let featured = favorites ?? []
                PhotoViewerView(photos: featured.contains(photo) ? featured : [photo],
                                initial: photo, startsFavorited: true)
            }
            .sheet(isPresented: $showInbox) {
                NotificationInboxView(onNavigateToTab: onNavigateToTab)
            }
            .refreshable { await load() }
        }
        .task(id: isActive) {
            if isActive { await load() }
        }
        .onReceive(NotificationCenter.default.publisher(for: .kindredFavoriteChanged).receive(on: RunLoop.main)) { _ in
            if isActive && viewing == nil { Task { await loadFavorites() } }
        }
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.willEnterForegroundNotification)) { _ in
            if isActive { Task { await load() } }
        }
    }

    private var favoritesSection: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .firstTextBaseline) {
                heading("Favorites")
                    .accessibilityIdentifier("home.favoritesHeading")
                Spacer(minLength: 8)
                NavigationLink {
                    HomeGalleryView(title: "Favorites", source: .favorites)
                } label: {
                    Text("See all")
                        .font(.body(15, weight: .semibold, relativeTo: .body))
                        .foregroundStyle(KindredTheme.accent)
                        .padding(.vertical, 8)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("See all favorites")
            }

            if let favorites, !favorites.isEmpty {
                if isWide, let featured = favorites.first {
                    tabletFavorites(featured, others: favorites.dropFirst())
                } else {
                    LazyVGrid(columns: columns, spacing: 6) {
                        ForEach(favorites) { photo in favoriteTile(photo) }
                    }
                }
            } else if favorites == nil && !favoritesFailed {
                skeleton(count: 4, aspectRatio: 1)
                    .accessibilityLabel("Loading favorites")
            } else if !favoritesFailed {
                Text("Tap the heart on a photo to see it here.")
                    .font(.kindredBody)
                    .foregroundStyle(KindredTheme.inkSecondary)
            }

            if favoritesFailed {
                retry("Couldn’t load favorites. Try again", action: loadFavorites)
            }
        }
    }

    private func tabletFavorites(_ featured: LibraryPhoto, others: ArraySlice<LibraryPhoto>) -> some View {
        VStack(spacing: 12) {
            Button {
                viewing = featured
            } label: {
                Color.clear.aspectRatio(2.65, contentMode: .fit)
                    .overlay {
                        ZStack {
                            KindredThumbnail(photo: featured)
                                .blur(radius: 28)
                                .overlay(.black.opacity(0.48))
                                .accessibilityHidden(true)
                            KindredThumbnail(photo: featured, variant: .preview,
                                             contentMode: .fit, placeholder: .clear)
                        }
                    }
                    .overlay(alignment: .bottomLeading) {
                        if let title = featured.photo_title, !title.isEmpty {
                            Text(title)
                                .font(.body(18, weight: .semibold, relativeTo: .headline))
                                .foregroundStyle(.white)
                                .lineLimit(2)
                                .padding(.horizontal, 14)
                                .padding(.vertical, 10)
                                .background(.black.opacity(0.62), in: .rect(cornerRadius: 12))
                                .padding(18)
                                .accessibilityHidden(true)
                        }
                    }
                    .clipShape(.rect(cornerRadius: 20))
            }
            .buttonStyle(.plain)
            .accessibilityLabel(featured.photo_title ?? "Featured favorite")
            .accessibilityIdentifier("home.featuredFavorite")

            if !others.isEmpty {
                HStack(spacing: 12) {
                    ForEach(others) { photo in favoriteTile(photo, aspectRatio: 1.9) }
                }
            }
        }
    }

    private func favoriteTile(_ photo: LibraryPhoto, aspectRatio: CGFloat = 1) -> some View {
        Button {
            viewing = photo
        } label: {
            Color.clear.aspectRatio(aspectRatio, contentMode: .fit)
                .overlay {
                    PhotoTile(photo: photo, cornerRadius: 12)
                }
                .overlay(alignment: .topTrailing) {
                    Image(systemName: "heart.fill")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(.white)
                        .shadow(color: .black.opacity(0.45), radius: 3, y: 1)
                        .padding(8)
                        .accessibilityHidden(true)
                }
                .clipShape(.rect(cornerRadius: 12))
        }
        .buttonStyle(.plain)
    }

    private var albumsSection: some View {
        VStack(alignment: .leading, spacing: 14) {
            heading("Albums")
            if let albums, !albums.isEmpty {
                LazyVGrid(columns: columns, alignment: .leading, spacing: 16) {
                    ForEach(albums, id: \.id) { album in
                        if let id = album.id {
                            NavigationLink {
                                HomeGalleryView(title: album.name, source: .album(id: id))
                            } label: {
                                HomeAlbumTile(album: album, albumID: id, expanded: isWide)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            } else if albums == nil && !albumsFailed {
                skeleton(count: 2, aspectRatio: 1.2)
                    .accessibilityLabel("Loading albums")
            } else if !albumsFailed {
                Text("Your albums will appear here.")
                    .font(.kindredBody)
                    .foregroundStyle(KindredTheme.inkSecondary)
            }

            if albumsFailed {
                retry("Couldn’t load albums. Try again", action: loadAlbums)
            }
        }
    }

    private func heading(_ title: String) -> some View {
        Text(title)
            .font(.display(isWide ? 35 : 28, weight: .bold, relativeTo: .largeTitle))
            .foregroundStyle(KindredTheme.ink)
            .accessibilityAddTraits(.isHeader)
    }

    private func skeleton(count: Int, aspectRatio: CGFloat) -> some View {
        LazyVGrid(columns: columns, spacing: 6) {
            ForEach(0..<count, id: \.self) { _ in
                RoundedRectangle(cornerRadius: 12)
                    .fill(KindredTheme.tile)
                    .aspectRatio(aspectRatio, contentMode: .fit)
            }
        }
        .accessibilityElement(children: .ignore)
    }

    private func retry(_ title: String, action: @escaping () async -> Void) -> some View {
        Button(title) { Task { await action() } }
            .font(.kindredCaption.weight(.semibold))
            .foregroundStyle(KindredTheme.accent)
            .frame(minHeight: 44, alignment: .leading)
            .multilineTextAlignment(.leading)
    }

    private func load() async {
        async let favoriteTask: Void = loadFavorites()
        async let albumTask: Void = loadAlbums()
        _ = await (favoriteTask, albumTask)
        if !Task.isCancelled { await inboxVM.loadSyncHistory() }
    }

    private func loadFavorites() async {
        let request = UUID()
        favoritesRequest = request
        do {
            let page = DemoDataProvider.shared.isActive
                ? DemoDataProvider.shared.favoritesPage()
                : try await APIClient.shared.favorites(media: .photo, limit: 4)
            guard !Task.isCancelled, favoritesRequest == request else { return }
            withAnimation(reduceMotion ? nil : KindredTheme.ease(0.18)) {
                favorites = Array(page.photos.prefix(4))
                favoritesFailed = false
            }
        } catch where !Task.isCancelled && favoritesRequest == request {
            favoritesFailed = true
        } catch {}
    }

    private func loadAlbums() async {
        do {
            let result = DemoDataProvider.shared.isActive
                ? DemoDataProvider.shared.homeAlbums
                : try await APIClient.shared.albums()
            guard !Task.isCancelled else { return }
            albums = result.filter { $0.id != nil }
            albumsFailed = false
        } catch where !Task.isCancelled {
            albumsFailed = true
        } catch {}
    }
}

struct HomeAlbumTile: View {
    let album: Album
    let albumID: String
    var expanded = false
    @State private var cover: LibraryPhoto?

    var body: some View {
        CollectionTile(title: album.name, photo: album.coverPhoto ?? cover, expanded: expanded)
            .task(id: album) {
                guard album.photo_count > 0 else { cover = nil; return }
                guard album.coverPhoto == nil else { return }
                if DemoDataProvider.shared.isActive {
                    cover = DemoDataProvider.shared.albumPage(id: albumID).photos.first
                } else if cover == nil,
                          let page = try? await APIClient.shared.libraryPhotos(albumID: albumID, limit: 1),
                          !Task.isCancelled {
                    cover = page.photos.first
                }
            }
    }
}

struct CollectionTile: View {
    let title: String
    let photo: LibraryPhoto?
    var expanded = false
    var subtitle: String? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: expanded ? 9 : 5) {
            Color.clear.aspectRatio(expanded ? 1.85 : 1.2, contentMode: .fit)
                .background(KindredTheme.tile)
                .overlay {
                    if let photo { KindredThumbnail(photo: photo, cornerRadius: 12) }
                }
                .clipShape(.rect(cornerRadius: 12))
                .accessibilityHidden(true)

            Text(title)
                .font(.body(16, weight: .semibold, relativeTo: .body))
                .foregroundStyle(KindredTheme.ink)
                .lineLimit(2)
            if let subtitle {
                Text(subtitle)
                    .font(.kindredCaption)
                    .foregroundStyle(KindredTheme.inkSecondary)
            }
        }
        .accessibilityLabel(title)
        .accessibilityValue(subtitle ?? "")
    }
}

struct HomeGalleryView: View {
    let title: String
    let source: GalleryViewModel.Source
    var media: MediaFilter = .all
    var eventAlbumID: String?
    var canAssignPet = false
    var namedPet: NamedPet?
    var onPetSaved: ((NamedPet) -> Void)?
    @State private var session = SessionManager.shared
    @State private var updatedPet: NamedPet?
    @State private var petEdit: PetEdit?
    @State private var professionalOnly = false
    @State private var professionalCount = 0
    @State private var gallery = GalleryViewModel()
    @State private var viewing: LibraryPhoto?
    @State private var favoritesChanged = false
    @Environment(\.horizontalSizeClass) private var widthClass

    private let petSelectionLimit = 250
    private var currentPet: NamedPet? { updatedPet ?? namedPet }
    private var canEditPets: Bool {
        (canAssignPet || currentPet != nil) && session.currentUser?.role == "admin"
            && !DemoDataProvider.shared.isActive
    }

    private var expanded: Bool { KindredTabletLayout.isExpanded(widthClass) }

    private var columns: [GridItem] {
        if expanded { return [GridItem(.adaptive(minimum: 150), spacing: 10)] }
        return Array(repeating: GridItem(.flexible(), spacing: 3), count: 3)
    }

    var body: some View {
        ScrollView {
            if (gallery.isLoading || gallery.hasMore) && gallery.photos.isEmpty && gallery.error == nil {
                ProgressView()
                    .frame(maxWidth: .infinity)
                    .padding(32)
            } else if gallery.photos.isEmpty {
                if gallery.error != nil {
                    ContentUnavailableView {
                        Label("Couldn’t load photos", systemImage: "photo")
                    } actions: {
                        Button("Try again") { Task { await gallery.reload() } }
                    }
                } else {
                    ContentUnavailableView("No photos yet", systemImage: "photo")
                }
            } else {
                LazyVGrid(columns: columns, spacing: expanded ? 10 : 3) {
                    ForEach(gallery.photos) { photo in
                        Button {
                            if gallery.isSelecting {
                                if gallery.selection.count < petSelectionLimit || gallery.selection.contains(photo.photo_id) {
                                    gallery.toggleSelection(photo)
                                }
                            } else {
                                viewing = photo
                            }
                        } label: {
                            PhotoTile(photo: photo)
                                .aspectRatio(1, contentMode: .fit)
                                .overlay(alignment: .topTrailing) {
                                    if gallery.isSelecting {
                                        Image(systemName: gallery.selection.contains(photo.photo_id)
                                              ? "checkmark.circle.fill" : "circle")
                                            .foregroundStyle(.white)
                                            .shadow(radius: 3)
                                            .padding(6)
                                    }
                                }
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(gallery.selection.contains(photo.photo_id) ? .isSelected : [])
                        .accessibilityIdentifier("collection.photo.\(photo.id)")
                        .task { await gallery.loadMoreIfNeeded(currentItem: photo) }
                    }
                }
                .padding(3)
                if gallery.isLoadingMore {
                    ProgressView().padding()
                }
                if gallery.error != nil {
                    Button("Couldn’t load all photos. Reload") { Task { await gallery.reload() } }
                        .padding()
                }
            }
        }
        .navigationTitle(gallery.isSelecting ? gallery.selectionTitle : currentPet?.name ?? title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if canEditPets {
                ToolbarItem(placement: .topBarTrailing) {
                    if gallery.isSelecting {
                        Button("Cancel") { gallery.endSelecting() }
                    } else if let pet = currentPet {
                        Menu("Edit pet", systemImage: "ellipsis.circle") {
                            Button("Rename pet") { petEdit = .rename(pet) }
                            Button("Remove photos") { gallery.beginSelecting() }
                                .disabled(gallery.photos.isEmpty)
                        }
                    } else if !gallery.photos.isEmpty {
                        Button("Select") { gallery.beginSelecting() }
                    }
                }
            }
        }
        .sheet(item: $petEdit) { edit in
            PetEditSheet(edit: edit) { pet in
                updatedPet = currentPet == nil ? nil : pet
                gallery.endSelecting()
                onPetSaved?(pet)
                if currentPet != nil { Task { await gallery.reload() } }
            }
        }
        .safeAreaInset(edge: .bottom) {
            if canEditPets && gallery.isSelecting {
                Button(currentPet == nil ? "Add to pet" : "Remove from pet") {
                    let ids = Array(gallery.selection)
                    if let pet = currentPet {
                        petEdit = .remove(pet, ids)
                    } else {
                        petEdit = .assign(ids)
                    }
                }
                .buttonStyle(.borderedProminent)
                .disabled(gallery.selection.isEmpty)
                .frame(maxWidth: .infinity)
                .padding(12)
                .background(KindredTheme.bg)
            }
        }
        .toolbar(.visible, for: .navigationBar)
        .kindredPaperBackground()
        .fullScreenCover(item: $viewing, onDismiss: {
            guard favoritesChanged else { return }
            favoritesChanged = false
            Task { await gallery.reload() }
        }) { photo in
            if photo.isVideo {
                VideoPlayerView(video: photo)
            } else {
                PhotoViewerView(photos: gallery.photos, initial: photo, startsFavorited: source == .favorites)
            }
        }
        .safeAreaInset(edge: .top) {
            if professionalCount > 0 {
                Picker("Photos to show", selection: $professionalOnly) {
                    Text("All").tag(false)
                    Text("Professional").tag(true)
                }
                .pickerStyle(.segmented)
                .padding(.horizontal, KindredTheme.gutter)
                .padding(.vertical, 6)
                .background(KindredTheme.bg)
            }
        }
        .task(id: eventAlbumID) {
            guard let eventAlbumID else { return }
            if DemoDataProvider.shared.isActive {
                professionalCount = DemoDataProvider.shared.albumPage(id: eventAlbumID, professional: true).photos.count
            } else if let count = try? await APIClient.shared.professionalPhotoCount(albumID: eventAlbumID),
                      !Task.isCancelled {
                professionalCount = count
            }
        }
        .task(id: professionalOnly) {
            gallery.source = source
            gallery.media = professionalOnly ? .photo : media
            gallery.professional = professionalOnly
            await gallery.reload()
        }
        .refreshable { await gallery.reload() }
        .onReceive(NotificationCenter.default.publisher(for: .kindredFavoriteChanged).receive(on: RunLoop.main)) { _ in
            guard source == .favorites else { return }
            if viewing != nil { favoritesChanged = true }
            else { Task { await gallery.reload() } }
        }
    }
}

private enum PetEdit: Identifiable {
    case assign([String])
    case rename(NamedPet)
    case remove(NamedPet, [String])

    var id: String { title }

    var title: String {
        switch self {
        case .assign: "Add to pet"
        case .rename: "Rename pet"
        case .remove: "Remove from pet"
        }
    }
}

private struct PetEditSheet: View {
    let edit: PetEdit
    let onSaved: (NamedPet) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var pets: [NamedPet]?
    @State private var target = ""
    @State private var failure: String?
    @State private var saving = false
    @State private var draftID = UUID()

    private var trimmedName: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }

    private var canSave: Bool {
        switch edit {
        case .assign: pets != nil && (!target.isEmpty || validName)
        case .rename: validName
        case .remove: true
        }
    }

    private var validName: Bool { !trimmedName.isEmpty && trimmedName.unicodeScalars.count <= 100 }

    var body: some View {
        NavigationStack {
            Form {
                switch edit {
                case .assign:
                    if let pets {
                        Picker("Pet", selection: $target) {
                            Text("New pet").tag("")
                            ForEach(pets) { Text($0.name).tag($0.id) }
                        }
                        if target.isEmpty { TextField("Pet name", text: $name) }
                    } else if failure == nil {
                        ProgressView()
                    } else {
                        Button("Try again") { Task { await load() } }
                    }
                case .rename:
                    TextField("Pet name", text: $name)
                case .remove(let pet, let ids):
                    Text("Remove \(ids.count) selected photos from \(pet.name)?")
                }
                if let failure { Text(failure).foregroundStyle(.red) }
            }
            .disabled(saving)
            .navigationTitle(edit.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }.disabled(saving)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { Task { await save() } }.disabled(!canSave || saving)
                }
            }
        }
        .interactiveDismissDisabled(saving)
        .task { await load() }
    }

    private func load() async {
        switch edit {
        case .assign:
            failure = nil
            do {
                pets = try await APIClient.shared.namedPets()
            } catch {
                failure = "Couldn’t load named pets."
            }
        case .rename(let pet):
            name = pet.name
        case .remove:
            break
        }
    }

    private func save() async {
        guard !saving else { return }
        saving = true
        failure = nil
        defer { saving = false }
        do {
            let api = APIClient.shared
            let pet: NamedPet
            switch edit {
            case .assign(let ids):
                if target.isEmpty {
                    pet = try await api.createNamedPet(id: draftID, name: trimmedName, photoIDs: ids)
                } else {
                    pet = try await api.updateNamedPetPhotos(id: target, add: ids)
                }
            case .rename(let petToRename):
                pet = try await api.renameNamedPet(id: petToRename.id, name: trimmedName)
            case .remove(let petToEdit, let ids):
                pet = try await api.updateNamedPetPhotos(id: petToEdit.id, remove: ids)
            }
            onSaved(pet)
            dismiss()
        } catch {
            failure = "Couldn’t save changes. Try again."
        }
    }
}
