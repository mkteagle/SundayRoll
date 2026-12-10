import Photos
import SwiftUI

struct BackupSettingsView: View {
    @State private var photos = PhotoLibraryManager.shared
    @State private var sync = SyncManager.shared
    @State private var uploader = FlickrUploader.shared
    @State private var showsUploadLimit = false
    @State private var isStartingBackup = false
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        SettingsPage("Backup & Sync") {
            if photos.authorizationStatus == .denied || photos.authorizationStatus == .restricted {
                permissionNotice
            } else {
                backupStatus
            }

            NavigationLink {
                BackupActivityView()
            } label: {
                SettingsLinkLabel("Activity", icon: "list.bullet.rectangle")
                    .kindredGroupedCard()
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("backup.activity")

            VStack(spacing: 0) {
                Toggle("Auto-backup", isOn: Binding(get: { sync.autoSyncEnabled }, set: sync.setAutoSync))
                    .accessibilityIdentifier("backup.autoBackup")
                    .padding(14)

                Divider()

                Toggle("Only on Wi-Fi", isOn: Binding(get: { sync.wifiOnly }, set: sync.setWiFiOnly))
                    .accessibilityIdentifier("backup.wifiOnly")
                    .padding(14)
            }
            .font(.kindredLabel)
            .tint(KindredTheme.accent)
            .kindredGroupedCard()

            DisclosureGroup("Upload limit", isExpanded: $showsUploadLimit) {
                Stepper(
                    value: Binding(get: { sync.uploadLimit }, set: sync.setUploadLimit),
                    in: 1...4
                ) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text("Simultaneous uploads")
                        Text(uploader.isUploading
                             ? "Limit \(sync.uploadLimit) · using up to \(uploader.activeUploadLimit)"
                             : "Up to \(sync.uploadLimit) · slows down when the NAS is busy")
                            .font(.kindredCaption)
                            .foregroundStyle(KindredTheme.inkSecondary)
                    }
                }
                .accessibilityIdentifier("backup.uploadLimit.stepper")
            }
            .disclosureGroupStyle(SettingsDisclosureStyle())
            .kindredGroupedCard()
        }
        .task {
            let firstRequest = PHPhotoLibrary.authorizationStatus(for: .readWrite) == .notDetermined
            await photos.requestAuthorization()
            if firstRequest { sync.resumeBackupInForeground(scanForNewPhotos: true) }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { Task { await photos.refreshAuthorizedPhotos() } }
        }
        .refreshable { await photos.refreshAuthorizedPhotos() }
    }

    private var backupStatus: some View {
        let remaining = photos.notUploadedPhotos.count
        let saved = max(0, photos.totalDevicePhotos - remaining)
        let connectionWait = sync.connectionWaitReason
        return VStack(alignment: .leading, spacing: 10) {
            if photos.isLoading && photos.totalDevicePhotos == 0 {
                ProgressView()
                    .accessibilityLabel("Loading photos")
            } else if photos.totalDevicePhotos > 0 {
                Text(remaining == 0 ? "Backup up to date" : "\(remaining) \(remaining == 1 ? "item" : "items") to back up")
                    .font(.kindredLabel)
                    .foregroundStyle(KindredTheme.ink)
                Text("\(saved) of \(photos.totalDevicePhotos) backed up")
                    .font(.kindredCaption)
                    .foregroundStyle(KindredTheme.inkSecondary)
            } else if photos.authorizationStatus != .notDetermined {
                Text("No photos to back up")
                    .font(.kindredLabel)
                    .foregroundStyle(KindredTheme.ink)
            }

            if uploader.isUploading {
                Text(connectionWait ?? (uploader.isDownloadingFromICloud ? "Downloading originals from iCloud" : "Backing up originals"))
                    .font(.kindredLabel)
                ProgressView(value: uploader.totalProgress)
                    .tint(KindredTheme.accent)
                    .accessibilityLabel("Backup progress")
                Text("\(uploader.uploadedCount) of \(uploader.totalCount) saved in this backup")
                    .font(.kindredCaption)
                    .foregroundStyle(KindredTheme.inkSecondary)
                KindredButton(title: "Pause backup", style: .ghost, isSmall: true) {
                    uploader.pauseBackup()
                }
            } else if remaining > 0 {
                if uploader.isPaused {
                    Text("Backup paused")
                        .font(.kindredCaption)
                        .foregroundStyle(KindredTheme.inkSecondary)
                }
                if let connectionWait {
                    Text(connectionWait)
                        .font(.kindredCaption)
                        .foregroundStyle(KindredTheme.inkSecondary)
                }
                let actionTitle = uploader.isPaused ? "Resume backup" : "Back up now"
                KindredButton(title: isStartingBackup ? "Preparing backup…" : actionTitle,
                              icon: "icloud.and.arrow.up", isFullWidth: true, isLoading: isStartingBackup) {
                    Task {
                        guard !isStartingBackup else { return }
                        isStartingBackup = true
                        defer { isStartingBackup = false }
                        await uploader.uploadAssets(photos.notUploadedPhotos, userInitiated: true)
                        await photos.fetchPhotos()
                    }
                }
                .disabled(isStartingBackup || !sync.canUploadNow)
            }

            if let error = uploader.lastError, !uploader.isPaused, connectionWait == nil {
                Text(error)
                    .font(.kindredCaption)
                    .foregroundStyle(KindredTheme.dangerText)
            }
            if photos.authorizationStatus == .limited {
                Text("Backup includes the items you’ve shared with Sunday Roll.")
                    .font(.kindredCaption)
                    .foregroundStyle(KindredTheme.inkSecondary)
                KindredButton(title: "Manage photo access", style: .ghost, isSmall: true, action: openSystemSettings)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var permissionNotice: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Photo access is off")
                .font(.kindredLabel)
            Text("Allow photo access in iPhone Settings to start a backup.")
                .font(.kindredCaption)
                .foregroundStyle(KindredTheme.inkSecondary)
            KindredButton(title: "Open iPhone Settings", icon: "gear", style: .ghost, isSmall: true) {
                openSystemSettings()
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func openSystemSettings() {
        if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
    }
}
