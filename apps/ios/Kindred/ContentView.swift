import SwiftUI

/// Shared navigation for iPhone, iPad, and resizable windows.
struct ContentView: View {
    @State private var selectedTab = 0
    @State private var visitedTabs: Set<Int> = [0]
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        ZStack {
            KindredTheme.bg.ignoresSafeArea()

            GeometryReader { geometry in
                let sidebar = KindredTabletLayout.isExpanded(sizeClass) && geometry.size.width >= 1100
                HStack(spacing: 0) {
                    if sidebar, !KindredChrome.shared.hidesTabBar {
                        KindredTabBar(selectedTab: Binding(get: { selectedTab }, set: selectTab), sidebar: true)
                            .transition(.move(edge: .leading))
                    }
                    VStack(spacing: 0) {
                        tabContent
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                            .clipped()

                        if !sidebar, !KindredChrome.shared.hidesTabBar {
                            KindredTabBar(selectedTab: Binding(get: { selectedTab }, set: selectTab))
                                .transition(.move(edge: .bottom))
                        }
                    }
                    .environment(\.kindredSidebarVisible, sidebar && !KindredChrome.shared.hidesTabBar)
                }
            }
        }
        .ignoresSafeArea(.keyboard)
    }

    private var tabContent: some View {
        ZStack {
            // Keep visited tabs mounted to preserve their scroll position and drafts.
            HomeView(isActive: selectedTab == 0, onNavigateToTab: { tab in
                withAnimation(KindredTheme.ease(0.16)) { selectTab(tab) }
            })
            .opacity(selectedTab == 0 ? 1 : 0)
            .allowsHitTesting(selectedTab == 0)
            .accessibilityHidden(selectedTab != 0)

            if visitedTabs.contains(1) {
                LibraryView()
                    .opacity(selectedTab == 1 ? 1 : 0)
                    .allowsHitTesting(selectedTab == 1)
                    .accessibilityHidden(selectedTab != 1)
            }

            if visitedTabs.contains(2) {
                SearchView(isActive: selectedTab == 2, onNavigateToTab: selectTab)
                    .opacity(selectedTab == 2 ? 1 : 0)
                    .allowsHitTesting(selectedTab == 2)
                    .accessibilityHidden(selectedTab != 2)
            }

            if visitedTabs.contains(3) {
                SettingsView()
                    .opacity(selectedTab == 3 ? 1 : 0)
                    .allowsHitTesting(selectedTab == 3)
                    .accessibilityHidden(selectedTab != 3)
            }
        }
    }

    private func selectTab(_ tab: Int) {
        visitedTabs.insert(tab)
        selectedTab = tab
    }
}
