# Lime — Quests & Rewards

Lime saves data locally in the browser and can optionally sync a family between devices with Supabase.

On a new device, enter a display name (not a login), choose a language and currency (EUR is the default), then choose **User** or **Provider**. Names are shared with connected family devices. Lime shows a short guide to the selected role. The role is saved for the device and cannot be switched within the app; use separate devices for the two roles. Existing installations keep their saved role.

## Run it

1. Open this folder in a terminal and install dependencies:

   ```powershell
   npm install
   ```

2. Start the app:

   ```powershell
   npm run dev
   ```

3. Open the local URL printed by Vite (usually `http://localhost:5173`).

## Enable device sync

1. Create a Supabase project and enable **Anonymous Sign-Ins** under Authentication providers.
2. In the Supabase SQL Editor, run [`supabase/schema.sql`](./supabase/schema.sql).
3. Copy `.env.example` to `.env.local` (`Copy-Item .env.example .env.local` in PowerShell) and fill in the project URL and publishable (or legacy anon) key from Supabase project settings. Never put a `service_role` or secret key in this app.
4. Restart the dev server, or build and redeploy the app so Vite includes the settings.
5. In Lime, open **Settings** on the device with the existing data and choose **Create family code**. On the other device, open the same deployed app and enter that code under **Device sharing**.

The family code grants access to the shared tasks, points, wishlist, and purchase alerts. Share it only with trusted household members. Each device keeps its own selected role, theme, language, and currency. Changes sync when both devices are online. If both devices have different edits when they reconnect, Lime pauses syncing and asks which device's version to keep; choosing one replaces the other version.

## Notifications

When Lime is open and family sync is connected, the user device gets an alert when the provider adds a quest. The provider device gets an alert when the user submits a quest for approval or requests a purchase. Enable notification permission in Lime and, if needed, in the device settings. Alerts are in-app and local device notifications; they are not delivered while Lime is closed.

## Language and currency

Choose English, German, Spanish, or French and EUR, USD, GBP, CAD, AUD, or CHF during first-run setup, or change them later in **Settings**. New devices default to EUR. Theme choices include Lime, Strawberry, Blueberry, Lemon, Orange, and Grape in light and dark modes. Monetary values are stored in euros and converted for display and new price entries using the latest available rates from the Frankfurter API. Rates are cached on the device for offline use; the settings page shows the rate date.

## Backup and restore

Use **Settings → Backup and restore** to download a JSON backup or restore one. Importing replaces the current device data; take a backup first if you need to keep it.

## Use on a phone

Deploy the app to an HTTPS host, then open it in a supported mobile browser and choose **Add to Home Screen** or **Install app**. Open it once while online to cache the app shell for later offline launches.

## Build a test APK

The Android app bundles Lime locally, so it can open without loading the website. Family sync still needs an internet connection.

1. Push the project, including `.github/workflows/build-android.yml`, to the repository's `main` branch. The workflow builds a debug APK automatically on each push.
2. To start another build manually, open the repository's **Actions** tab, select **Build Android APK**, choose **Run workflow**, and leave the branch set to `main`.
3. When a run finishes successfully, open it and download **lime-debug-apk** under **Artifacts**.
4. Extract the downloaded ZIP on your Android phone and tap `app-debug.apk`. If Android asks, allow installs from that browser or file manager, then install Lime.

This debug APK is intended for testing, not publishing to the Play Store. GitHub keeps the artifact for seven days. Installing a newer test APK over an existing one should preserve the app's local data; uninstalling the app removes data stored only on that device. APK files cannot be installed on iPhones.

## Deploy with GitHub Pages

The included [`.github/workflows/deploy-pages.yml`](./.github/workflows/deploy-pages.yml) workflow builds Lime and deploys it to GitHub Pages whenever you push to the `main` branch. It is configured to serve the app at **https://lime.imelda.de**.

1. In the domain provider's DNS settings, add a **CNAME** record:
   - Host/name: `lime`
   - Target/value: `random123456-code.github.io`
   - Leave the TTL at its default.
2. In the `lime-app` GitHub repository, open **Settings → Pages**, enter `lime.imelda.de` under **Custom domain**, and save.
3. Wait for GitHub to verify the DNS record, then enable **Enforce HTTPS** in **Settings → Pages**.
4. In the repository, open **Settings → Secrets and variables → Actions → New repository secret** and add:
   - `VITE_SUPABASE_URL`: your Supabase project URL.
   - `VITE_SUPABASE_ANON_KEY`: your Supabase publishable key or legacy anon key. Never use a `service_role` or secret key.
5. In **Settings → Pages**, set the build and deployment source to **GitHub Actions**.
6. Push the project files, including `public/CNAME`, to the repository's `main` branch. The deploy workflow will publish the site at `https://lime.imelda.de`.
7. Open the HTTPS address on each phone. On the first device, create a family code in **Settings → Device sharing**; join from the other devices.

DNS changes can take some time to become visible. The workflow builds for the domain root, which is needed for Vite, the router, and PWA assets to work correctly at `lime.imelda.de`. Each push to `main` triggers a new deployment.
