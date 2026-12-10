import SwiftUI

struct TVSettings: View {
    @Environment(TVModel.self) private var model
    let open: (TVPage) -> Void
    @AppStorage("tvSlideSeconds") private var slideSeconds = 5
    @State private var confirmSignOut = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 27) {
                Text("Settings").tvTitle()
                TVSettingsRow(title: "Account", symbol: "person.crop.circle", value: model.session?.user.display_name)
                TVSettingsRow(title: "Server", symbol: "server.rack", value: model.server.host)
                TVButton(action: { open(.appearance) }) {
                    TVSettingsRow(title: "Appearance", symbol: "paintbrush", chevron: true)
                }
                TVSettingsRow(title: "Slideshow interval", symbol: "play.rectangle")
                HStack(spacing: 22) {
                    ForEach([3, 5, 10, 20], id: \.self) { seconds in
                        TVButton(action: { slideSeconds = seconds }) {
                            TVPill(title: "\(seconds) seconds", selected: slideSeconds == seconds)
                        }
                        .accessibilityAddTraits(slideSeconds == seconds ? .isSelected : [])
                    }
                }
                TVButton(action: { confirmSignOut = true }) {
                    TVSettingsRow(title: model.isSigningOut ? "Signing out…" : "Sign out",
                                  symbol: "rectangle.portrait.and.arrow.right", chevron: true)
                }
                .disabled(model.isSigningOut)
                if let error = model.signOutError {
                    Text(error)
                    TVButton(action: { model.clearSession() }) { TVPill(title: "Sign out on this TV") }
                }
            }
            .frame(maxWidth: 1260)
            .padding(20)
        }
        .confirmationDialog("Sign out of Sunday Roll on this TV?", isPresented: $confirmSignOut) {
            Button("Sign out", role: .destructive) { Task { await model.signOut() } }
            Button("Cancel", role: .cancel) {}
        }
    }
}

struct TVAppearanceSettings: View {
    @Environment(TVModel.self) private var model
    @Environment(\.tvColors) private var colors
    let open: (TVPage) -> Void
    @AppStorage("tvTheme") private var mode: TVTheme = .system
    @AppStorage("tvMatchHeroColors") private var matchHeroColors = true

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 28) {
                Text("Appearance").tvTitle()
                HStack(spacing: 24) {
                    Label("Theme", systemImage: "circle.lefthalf.filled")
                        .font(.system(size: 32, weight: .semibold))
                    Spacer()
                    ForEach(TVTheme.allCases, id: \.self) { theme in
                        TVButton(action: { mode = theme }) { TVPill(title: theme.rawValue, selected: theme == mode) }
                            .accessibilityAddTraits(theme == mode ? .isSelected : [])
                    }
                }
                .padding(20)
                .background(colors.surface, in: .rect(cornerRadius: 14))
                TVButton(action: { open(.heroPicker) }) {
                    HStack(spacing: 20) {
                        Label("Hero photo", systemImage: "photo.on.rectangle")
                        Spacer()
                        if let hero = model.hero {
                            TVImage(id: hero.photoID, width: 320)
                                .frame(width: 137, height: 77).clipShape(.rect(cornerRadius: 8))
                        }
                        Text("Choose from library")
                        Image(systemName: "chevron.right").accessibilityHidden(true)
                    }
                    .font(.system(size: 31, weight: .semibold))
                    .padding(20)
                    .background(colors.surface, in: .rect(cornerRadius: 14))
                }
                TVButton(action: { matchHeroColors.toggle() }) {
                    TVSettingsRow(title: "Match hero colors", symbol: "eyedropper.halffull",
                                  value: matchHeroColors ? "On" : "Off")
                }
                Text("Use your hero photo to tint the interface.").foregroundStyle(colors.secondary)
                if model.hero != nil {
                    TVButton(action: { model.setHero(nil) }) { TVPill(title: "Use default hero", icon: "arrow.uturn.backward") }
                }
            }
            .frame(maxWidth: 1260)
            .padding(20)
        }
    }
}

struct TVHeroPicker: View {
    @Environment(TVModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Environment(\.tvColors) private var colors
    @State private var photos: [LibraryPhoto] = []
    @State private var selected: LibraryPhoto?
    @FocusState private var confirmFocused: Bool
    @State private var cursor: String?
    @State private var error: String?
    @State private var loading = true
    @State private var attempt = 0

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 30) {
                HStack(spacing: 24) {
                    Text("Choose a hero photo").tvTitle()
                    Spacer()
                    TVButton(action: {
                        guard let selected else { return }
                        model.setHero(selected)
                        dismiss()
                    }) {
                        TVPill(title: "Use this photo", selected: selected != nil)
                    }
                    .focused($confirmFocused)
                    .disabled(selected == nil)
                }
                if let error {
                    TVStatus(message: error, retry: {
                        if cursor == nil { attempt += 1 } else { self.error = nil }
                    })
                }
                else if photos.isEmpty {
                    TVStatus(message: loading ? "Loading photos…" : "Add photos to your library to choose a hero.", loading: loading)
                }
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 25), count: 3), spacing: 25) {
                    ForEach(photos) { photo in
                        let active = (selected?.id ?? model.hero?.photoID) == photo.id
                        TVButton(action: {
                            selected = photo
                        }) {
                            TVPhotoTile(photo: photo)
                                .overlay(alignment: .topTrailing) {
                                    if active {
                                        Image(systemName: "checkmark.circle.fill")
                                            .font(.system(size: 42)).foregroundStyle(colors.accent)
                                            .shadow(radius: 6).padding(15)
                                    }
                                }
                        }
                        .accessibilityLabel(photo.accessibleTitle)
                        .accessibilityAddTraits(active ? .isSelected : [])
                    }
                }
                if let cursor, error == nil {
                    TVPageTail(cursor: cursor) { await load(after: $0) }
                }
            }
            .padding(20)
        }
        .task(id: attempt) { await load() }
        .task(id: selected?.id) {
            if selected != nil { confirmFocused = true }
        }
    }

    private func load(after cursor: String? = nil) async {
        if let cursor, loading || cursor != self.cursor { return }
        loading = true
        error = nil
        defer { loading = false }
        do {
            let page = try await TVPhotoSource.library(.photo).page(using: model, cursor: cursor, limit: 24)
            guard !Task.isCancelled else { return }
            let previous = cursor == nil ? [] : photos
            var existing = Set(previous.map(\.id))
            photos = previous + page.photos.filter { existing.insert($0.id).inserted }
            self.cursor = page.next_cursor == cursor ? nil : page.next_cursor
        } catch {
            if !Task.isCancelled { self.error = error.localizedDescription }
        }
    }
}

struct TVSettingsRow: View {
    @Environment(\.tvColors) private var colors
    let title: String
    let symbol: String
    var value: String? = nil
    var chevron = false

    var body: some View {
        HStack(spacing: 20) {
            Label(title, systemImage: symbol).font(.system(size: 32, weight: .semibold))
            Spacer()
            if let value { Text(value).foregroundStyle(colors.secondary) }
            if chevron { Image(systemName: "chevron.right").accessibilityHidden(true) }
        }
        .font(.system(size: 29))
        .padding(.horizontal, 20)
        .frame(minHeight: 85)
        .background(colors.surface, in: .rect(cornerRadius: 14))
    }
}
