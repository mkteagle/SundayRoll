import Foundation
import Observation
import UIKit

@MainActor @Observable
final class TVModel {
    private static let sessionKey = "sunday-roll-tv-session"
    private static let serverKey = "sunday-roll-tv-server"

    private(set) var server = TVClient.hosted
    private(set) var session: TVSession?
    private(set) var activation: TVActivation?
    private(set) var activationMessage: String?
    private(set) var hero: TVHero?
    private(set) var heroPalette: TVPhotoColor?
    private(set) var signOutError: String?
    private(set) var isSigningOut = false
    var activationAttempt = UUID()

    private let imageCache: NSCache<NSString, UIImage> = {
        let cache = NSCache<NSString, UIImage>()
        cache.totalCostLimit = 72 * 1024 * 1024
        return cache
    }()

    init() {
        let storage = UserDefaults.standard
        if let saved = storage.string(forKey: Self.serverKey), let url = TVClient.serverURL(saved) {
            server = url
        }
        if let saved: TVSession = KeychainHelper.loadCodable(forKey: Self.sessionKey),
           saved.server == server,
           let expires = LibraryPhoto.parse(saved.grant.expires_at), expires > Date() {
            session = saved
            restoreHero()
        } else {
            KeychainHelper.delete(key: Self.sessionKey)
        }
    }

    var client: TVClient { TVClient(server: server, token: session?.grant.token) }

    var accountKey: String? {
        session.map { "tv-hero-\($0.server.absoluteString)-\($0.user.id)" }
    }

    func changeServer(_ newServer: URL) {
        guard session == nil else { return }
        server = newServer
        UserDefaults.standard.set(newServer.absoluteString, forKey: Self.serverKey)
        activationAttempt = UUID()
    }

    func activate() async {
        guard session == nil else { return }
        let client = self.client
        let attempt = activationAttempt
        activation = nil
        activationMessage = nil
        do {
            let code: TVActivation = try await client.send("auth/tv/device", method: "POST")
            try Task.checkCancellation()
            guard attempt == activationAttempt, TVClient.activationURL(code.verification_uri) else {
                if attempt == activationAttempt { activationMessage = "Your server needs a web address for TV sign-in." }
                return
            }
            activation = code
            let clock = ContinuousClock()
            let deadline = clock.now + .seconds(code.expires_in)
            var delay = max(5, code.interval)
            while clock.now < deadline {
                try await Task.sleep(for: .seconds(delay))
                guard clock.now < deadline else { break }
                do {
                    let poll: TVPoll = try await client.send("auth/tv/token", method: "POST",
                                                            body: ["device_code": code.device_code])
                    try Task.checkCancellation()
                    guard attempt == activationAttempt else { return }
                    if poll.status == "authorized", let grant = poll.session, let user = poll.user {
                        let saved = TVSession(server: client.server, grant: grant, user: user)
                        guard let data = try? JSONEncoder().encode(saved),
                              KeychainHelper.save(key: Self.sessionKey, data: data) else {
                            activationMessage = "Apple TV couldn’t save your sign-in. Request a new code."
                            return
                        }
                        session = saved
                        restoreHero()
                        activation = nil
                        return
                    }
                    delay = max(5, code.interval)
                } catch let error as TVClient.ClientError where error.status == 429 {
                    delay += 5
                } catch let error as TVClient.ClientError where error.status == 410 {
                    break
                } catch is URLError {
                    try Task.checkCancellation()
                    delay = min(delay * 2, 30)
                }
            }
            guard attempt == activationAttempt, !Task.isCancelled else { return }
            activation = nil
            activationMessage = "That TV code expired. Request a new one to continue."
        } catch {
            guard attempt == activationAttempt, !Task.isCancelled else { return }
            activationMessage = (error as? TVClient.ClientError)?.status == 404
                ? "This server doesn’t support Apple TV sign-in yet."
                : "Couldn’t start sign-in. Check your server and try again."
        }
    }

    func get<T: Decodable & Sendable>(_ path: String, _ query: [URLQueryItem] = []) async throws -> T {
        let current = client
        do {
            return try await current.get(path, query: query)
        } catch let error as TVClient.ClientError where error.status == 401 {
            if current.token != nil, current.token == session?.grant.token { clearSession() }
            throw error
        }
    }

    func image(_ id: String, width: Int) async throws -> UIImage {
        let current = client
        let key = "\(id)-\(width)" as NSString
        if let cached = imageCache.object(forKey: key) { return cached }
        do {
            let image = try await current.image(id, width: width)
            try Task.checkCancellation()
            guard current.token == session?.grant.token else { throw CancellationError() }
            imageCache.setObject(image, forKey: key, cost: Int(image.size.width * image.size.height * 4))
            return image
        } catch let error as TVClient.ClientError where error.status == 401 {
            if current.token != nil, current.token == session?.grant.token { clearSession() }
            throw error
        }
    }

    func setHero(_ photo: LibraryPhoto?) {
        guard let accountKey else { return }
        hero = photo.map { TVHero(photoID: $0.id, title: $0.photo_title) }
        heroPalette = nil
        UserDefaults.standard.set(hero.flatMap { try? JSONEncoder().encode($0) }, forKey: accountKey)
    }

    func loadHeroPalette(_ photoID: String?) async {
        heroPalette = nil
        guard let photoID, let image = try? await image(photoID, width: 320),
              !Task.isCancelled else { return }
        heroPalette = TVPhotoColor.extract(from: image)
    }

    func signOut() async {
        guard !isSigningOut, session != nil else { return }
        isSigningOut = true
        signOutError = nil
        defer { isSigningOut = false }
        struct Reply: Decodable { let ok: Bool }
        do {
            let _: Reply = try await client.send("auth/logout", method: "POST")
            clearSession()
        } catch let error as TVClient.ClientError where error.status == 401 {
            clearSession()
        } catch {
            signOutError = "Couldn’t reach the server. You can retry or sign out on this TV."
        }
    }

    func clearSession() {
        KeychainHelper.delete(key: Self.sessionKey)
        session = nil
        activation = nil
        activationMessage = nil
        hero = nil
        heroPalette = nil
        signOutError = nil
        imageCache.removeAllObjects()
        activationAttempt = UUID()
    }

    private func restoreHero() {
        guard let key = accountKey, let data = UserDefaults.standard.data(forKey: key) else { return }
        hero = try? JSONDecoder().decode(TVHero.self, from: data)
    }
}
