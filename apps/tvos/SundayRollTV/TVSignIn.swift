import SwiftUI

struct TVSignIn: View {
    @Environment(TVModel.self) private var model
    @Environment(\.tvColors) private var colors
    @State private var showServers = false
    @State private var serverDraft = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 38) {
            TVBrand()
            Spacer(minLength: 0)
            HStack(alignment: .center, spacing: 100) {
                VStack(alignment: .leading, spacing: 24) {
                    Text("Sign in to\nSunday Roll").tvTitle(96)
                    if let activation = model.activation {
                        Text("Scan to sign in, or open this address in a browser.").font(.system(size: 34))
                        Text(activation.verification_uri.absoluteString.replacingOccurrences(of: "https://", with: ""))
                            .font(.system(size: 29, weight: .semibold))
                            .lineLimit(2)
                        Text(activation.user_code.replacingOccurrences(of: "-", with: " "))
                            .font(.system(size: 62, weight: .heavy, design: .monospaced))
                            .tracking(4)
                            .padding(.horizontal, 25).padding(.vertical, 13)
                            .background(colors.surface, in: .rect(cornerRadius: 14))
                            .accessibilityLabel("TV code \(activation.user_code.map(String.init).joined(separator: " "))")
                    } else if model.activationMessage == nil {
                        ProgressView("Getting a TV code…").tint(colors.ink)
                    }
                    if let message = model.activationMessage {
                        Text(message).font(.system(size: 31)).foregroundStyle(colors.secondary)
                        TVButton(action: { model.activationAttempt = UUID() }) { TVPill(title: "Get a new code", selected: true) }
                    }
                    TVButton(action: {
                        serverDraft = model.server == TVClient.hosted ? "" : model.server.absoluteString
                        showServers = true
                    }) {
                        TVPill(title: "Use another server", icon: "server.rack")
                    }
                }
                .frame(maxWidth: 830, alignment: .leading)
                if let activation = model.activation {
                    TVQR(url: activation.link).frame(width: 375, height: 375)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 70)
        .padding(.vertical, 35)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(alignment: .trailing) {
            GeometryReader { proxy in
                Image("SignInPhoto").resizable().scaledToFill()
                    .frame(width: proxy.size.width, height: proxy.size.height).clipped()
                    .overlay {
                        LinearGradient(colors: [colors.background, colors.background.opacity(0.96),
                                                colors.background.opacity(colors.isDark ? 0.46 : 0.38)],
                                       startPoint: .leading, endPoint: .trailing)
                    }
            }
            .ignoresSafeArea()
        }
        .task(id: model.activationAttempt) { await model.activate() }
        .fullScreenCover(isPresented: $showServers) {
            TVServerSetup(address: $serverDraft)
        }
    }
}

private struct TVServerSetup: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(TVModel.self) private var model
    @Environment(\.tvColors) private var colors
    @Binding var address: String
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 28) {
            TVBrand()
            Text("Choose a server").tvTitle(85)
            TVButton(action: { select(TVClient.hosted) }) {
                TVPill(title: "Sunday Roll", icon: "house", selected: true)
            }
            Text("Custom server URL").font(.system(size: 29, weight: .semibold))
            TextField("https://photos.example.com", text: $address)
                .textContentType(.URL)
                .keyboardType(.URL)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
            if let error { Text(error).font(.system(size: 26)) }
            HStack(spacing: 26) {
                TVButton(action: {
                    guard let server = TVClient.serverURL(address) else {
                        error = "Enter the HTTPS address of your Sunday Roll API."
                        return
                    }
                    select(server)
                }) { TVPill(title: "Continue") }
                TVButton(action: { dismiss() }) { TVPill(title: "Back") }
            }
        }
        .frame(width: 900, alignment: .leading)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(colors.background.ignoresSafeArea())
    }

    private func select(_ url: URL) {
        model.changeServer(url)
        dismiss()
    }
}
