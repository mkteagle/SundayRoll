# Sunday Roll for Apple TV

Open `SundayRollTV.xcodeproj` and run the **SundayRollTV** scheme on tvOS 17 or later. The project uses the existing Sunday Roll bundle ID. After changing project settings, regenerate it with `xcodegen generate --spec apps/tvos/project.yml` from the repository root.

## Server setup

The default API is `https://api.sundayroll.app`. For a self-hosted library, use **Use another server** on the TV and enter the API’s HTTPS address. Configure `PUBLIC_WEB_URL` on the API to point to its Sunday Roll web app. The web app’s account backend and the TV API must use the same accounts database.

Apply the database migrations, including `043_tv_device_authorizations.sql`, before deploying the updated API and web app. The TV displays a QR code and a short code. Open the activation page in any browser, sign in to Sunday Roll, and approve the code shown on the TV. The TV uses its own session to load the library directly from the API.

**Settings → Appearance** controls the display theme and hero photo. Theme and color matching are TV preferences. Each account’s hero selection stays bound to its library on this TV.
