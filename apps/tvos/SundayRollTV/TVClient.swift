import Foundation
import UIKit

struct TVClient: Sendable {
    static let hosted = URL(string: "https://api.sundayroll.app")!
    let server: URL
    var token: String?

    static func serverURL(_ text: String) -> URL? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty,
              var url = URLComponents(string: trimmed.contains("://") ? trimmed : "https://\(trimmed)"),
              let host = url.host, !host.isEmpty, url.user == nil, url.password == nil,
              url.query == nil, url.fragment == nil, ["", "/"].contains(url.path)
        else { return nil }
        let secure = url.scheme?.lowercased() == "https"
        #if DEBUG
        let local = url.scheme == "http" && ["localhost", "127.0.0.1", "::1"].contains(host)
        #else
        let local = false
        #endif
        guard secure || local else { return nil }
        url.scheme = secure ? "https" : "http"
        url.path = ""
        return url.url
    }

    static func activationURL(_ value: URL) -> Bool {
        guard let parts = URLComponents(url: value, resolvingAgainstBaseURL: false),
              let host = parts.host, !host.isEmpty, parts.user == nil, parts.password == nil,
              parts.query == nil, parts.fragment == nil, parts.path.hasSuffix("/activate")
        else { return false }
        #if DEBUG
        if parts.scheme == "http", ["localhost", "127.0.0.1", "::1"].contains(host) { return true }
        #endif
        return parts.scheme == "https"
    }

    private static let session = URLSession(
        configuration: .ephemeral, delegate: RedirectPolicy(), delegateQueue: nil
    )

    private final class RedirectPolicy: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
            // Signed thumbnail redirects can leave the server. Account and authorization requests cannot.
            let current = response.url
            guard let url = request.url, url.scheme == "https", let host = url.host,
                  request.httpMethod == "GET", task.originalRequest?.url?.path.hasSuffix("/image") == true
            else { completionHandler(nil); return }
            if host == current?.host, current?.scheme == url.scheme, current?.port == url.port {
                completionHandler(request)
            } else if host.range(of: #"^[0-9a-f]{32}\.r2\.cloudflarestorage\.com$"#, options: .regularExpression) != nil,
                      url.path.range(of: #"^/[^/]+/thumbnails/v1/[0-9a-f-]+\.jpg$"#, options: .regularExpression) != nil,
                      url.query?.contains("X-Amz-Signature=") == true {
                completionHandler(URLRequest(url: url))
            } else {
                completionHandler(nil)
            }
        }
    }

    func get<T: Decodable & Sendable>(_ path: String, query: [URLQueryItem] = []) async throws -> T {
        try await send(path, query: query, method: "GET")
    }

    func send<T: Decodable & Sendable>(_ path: String, query: [URLQueryItem] = [], method: String,
                            body: [String: String]? = nil) async throws -> T {
        var request = makeRequest(path, query: query)
        request.httpMethod = method
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONEncoder().encode(body)
        }
        let (data, response) = try await Self.session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw ClientError(status: 0) }
        guard (200..<300).contains(http.statusCode) else { throw ClientError(status: http.statusCode) }
        return try JSONDecoder().decode(T.self, from: data)
    }

    func image(_ id: String, width: Int) async throws -> UIImage {
        let query = [
            URLQueryItem(name: "w", value: String(width)),
            URLQueryItem(name: "size", value: width <= 960 ? "n" : "h"),
            URLQueryItem(name: "format", value: width <= 960 ? "jpeg" : "webp")
        ]
        let request = makeRequest("photos/\(id)/image", query: query)
        let (data, response) = try await Self.session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw ClientError(status: 0) }
        guard (200..<300).contains(http.statusCode), let image = UIImage(data: data) else {
            throw ClientError(status: http.statusCode)
        }
        return image
    }

    func videoURL(_ id: String) -> URL {
        makeURL("photos/\(id)/local", query: [
            URLQueryItem(name: "variant", value: "original"),
            URLQueryItem(name: "playback", value: "auto"),
            URLQueryItem(name: "session_token", value: token),
        ])
    }

    private func makeRequest(_ path: String, query: [URLQueryItem]) -> URLRequest {
        var request = URLRequest(url: makeURL(path, query: query), timeoutInterval: 20)
        if let token { request.setValue(token, forHTTPHeaderField: "X-Session-Token") }
        return request
    }

    private func makeURL(_ path: String, query: [URLQueryItem]) -> URL {
        var url = URLComponents(url: server.appending(path: path), resolvingAgainstBaseURL: false)!
        url.queryItems = query.isEmpty ? nil : query
        return url.url!
    }

    struct ClientError: LocalizedError {
        let status: Int

        var errorDescription: String? {
            switch status {
            case 401: "Your session expired. Sign in again."
            case 403: "Your account doesn’t have access to this."
            case 404: "This item is unavailable on your server."
            case 429: "Too many requests. Try again shortly."
            default: "Sunday Roll couldn’t load this from your server."
            }
        }
    }
}

struct TVActivation: Decodable {
    let device_code: String
    let user_code: String
    let verification_uri: URL
    let expires_in: Int
    let interval: Int

    var link: URL {
        var url = URLComponents(url: verification_uri, resolvingAgainstBaseURL: false)!
        url.queryItems = [URLQueryItem(name: "code", value: user_code)]
        return url.url!
    }
}

struct TVGrant: Codable, Equatable {
    let token: String
    let expires_at: String
}

struct TVAccount: Codable, Equatable {
    let id: String
    let username: String
    let display_name: String
}

struct TVPoll: Decodable {
    let status: String
    let session: TVGrant?
    let user: TVAccount?
}

struct TVPerson: Decodable, Identifiable, Hashable {
    let album_id: String
    let display_name: String
    let cover_photo_id: String?

    var id: String { album_id }
}

struct TVPeoplePage: Decodable, Sendable {
    let albums: [TVPerson]
    let next_offset: Int?
}

struct TVSession: Codable, Equatable {
    let server: URL
    let grant: TVGrant
    let user: TVAccount
}

struct TVHero: Codable, Equatable {
    let photoID: String
    let title: String?
}
