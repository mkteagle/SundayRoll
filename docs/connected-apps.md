# Connect apps to SundayRoll

SundayRoll lets a library administrator approve read access to one album. Family Vault uses an OAuth callback to import photos and videos. Mellow uses a device code to play videos on Apple TV.

- [Household setup and troubleshooting](../apps/web/content/docs/features/connected-apps.mdx) covers approval, album access, and disconnecting an app.
- [Deployment and API examples](../apps/web/content/docs/reference/connected-apps.mdx) covers server configuration, the Family Vault callback, Mellow device approval, token refresh, and media delivery.

On a deployed SundayRoll instance, those pages are **Docs → Features → Connected Apps** and **Docs → Reference → Connected Media API**. Administrators manage approvals under **Settings → Connections → Connected apps**.

The apps need builds that implement these client flows. The existing Family Vault share-link photo importer works independently.
