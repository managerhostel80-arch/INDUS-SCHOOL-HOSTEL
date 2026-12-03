# Mobile push notifications

The app supports Web Push notifications for each phone or browser that enables them. Each device must opt in once. Push notifications can arrive while the app is closed.

## Configure the server

From the `server` directory, generate a VAPID key pair:

```powershell
npx web-push generate-vapid-keys
```

Add the generated values to the server's local `.env` file:

```dotenv
VAPID_PUBLIC_KEY=<generated public key>
VAPID_PRIVATE_KEY=<generated private key>
VAPID_SUBJECT=mailto:<an email address you control>
```

Keep `VAPID_PRIVATE_KEY` secret. Do not commit or share the server `.env` file.

## Store complaint photos permanently

The server uses ImageKit for complaint photos, videos, and completion evidence.
Create an ImageKit account, then add the private API key from the ImageKit
dashboard's Developer > API keys page to the backend service on Render:

```dotenv
IMAGEKIT_PRIVATE_KEY=<ImageKit private API key>
```

Keep `IMAGEKIT_PRIVATE_KEY` private. Redeploy the backend after setting it. New
media will be saved to ImageKit and stored in the database as ImageKit URLs.
Existing photos that already return 404 must be uploaded again; this change
cannot restore files that are no longer present on the server. In production,
media uploads return a clear configuration error instead of saving to temporary
local storage when ImageKit is not configured.

## Configure hosting

- Host the client on an HTTPS URL and the API on a publicly reachable HTTPS URL. A phone cannot use `localhost` to reach a server running on a different computer.
- Set `VITE_API_BASE_URL` to the API URL before building/deploying the client. Copy `client/.env.example` to `client/.env` for local development, then replace the value with the public API URL for deployment.
- Keep the server VAPID key pair stable. If the keys change, each phone must enable notifications again.
- Restart the backend and rebuild/redeploy the frontend after changing environment values.

## Enable a phone

Open the HTTPS app on each phone, install/add it to the home screen if desired, then tap **Enable phone alerts** and allow notifications. iPhone/iPad Web Push requires iOS/iPadOS 16.4 or later and the site added to the Home Screen.

The dashboard shows how many push notifications this device has received. The app icon badge uses the same per-device count, stored in that device's browser storage; it remains until the browser/site data is cleared. Icon badges are supported only by some mobile browsers and launchers, and usually require installing the site to the home screen. The dashboard count remains available if icon badges are unsupported.

Push delivery cannot be guaranteed 100% because the device may be offline, notifications may be blocked by system settings, or a push provider may reject delivery. The server retries temporary provider errors and logs how many subscribed devices accepted each send; provider acceptance does not guarantee that the phone displayed the notification.

## Send SMS alerts to selected numbers

SMS alerts use Twilio and are sent for each new maintenance complaint. Configure these values in the server's environment (for local development, use `server/.env`):

```dotenv
TWILIO_ACCOUNT_SID=<Twilio account SID>
TWILIO_AUTH_TOKEN=<Twilio auth token>
TWILIO_PHONE_NUMBER=<Twilio sender number in E.164 format>
SMS_RECIPIENTS=+15551234567,+15557654321
```

Use a Twilio-enabled sender number and list recipients in E.164 format, separated by commas. Keep the auth token secret. SMS is optional; when it is not configured, web push continues to work as before. Delivery depends on your Twilio account, destination-country rules, and available SMS balance.
