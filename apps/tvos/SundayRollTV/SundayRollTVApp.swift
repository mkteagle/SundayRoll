import SwiftUI

@main
struct SundayRollTVApp: App {
    @State private var model = TVModel()
    @AppStorage("tvTheme") private var mode: TVTheme = .system
    @AppStorage("tvMatchHeroColors") private var matchHeroColors = true

    var body: some Scene {
        WindowGroup {
            TVRoot(matchHeroColors: matchHeroColors)
                .environment(model)
                .preferredColorScheme(mode.preferredScheme)
        }
    }
}

private struct TVRoot: View {
    @Environment(TVModel.self) private var model
    @Environment(\.colorScheme) private var scheme
    let matchHeroColors: Bool

    var body: some View {
        let colors = TVColors(isDark: scheme == .dark, palette: matchHeroColors ? model.heroPalette : nil)
        Group {
            if model.session == nil {
                TVSignIn()
            } else {
                TVLibraryShell()
                    .id(model.accountKey)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .foregroundStyle(colors.ink)
        .background(colors.background.ignoresSafeArea())
        .environment(\.tvColors, colors)
        .task(id: model.hero?.photoID) { await model.loadHeroPalette(model.hero?.photoID) }
    }
}
