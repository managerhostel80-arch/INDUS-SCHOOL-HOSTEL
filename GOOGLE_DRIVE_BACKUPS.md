# Google Drive database backups

The Admin Settings page can save a database backup to Google Drive and restore a selected backup. Drive access is performed by the server; the service-account private key must never be placed in frontend settings or committed to GitHub.

## Configure the server

1. In Google Cloud, create a service account, enable the Google Drive API, and create a JSON key for the account.
2. Create a folder in a Google Shared Drive and give the service account's `client_email` access to that Shared Drive/folder. The service account needs permission to create, list, and read files. Shared Drives are required because service accounts do not have personal Drive storage.
3. Set `GOOGLE_DRIVE_FOLDER_ID` to the folder ID from its Drive URL.
4. Set the complete service-account JSON key as `GOOGLE_SERVICE_ACCOUNT_JSON_BASE64`. The server accepts either the raw JSON contents or their Base64-encoded form (including URL-safe Base64). Set this and `DB_BACKUP_KEY` as private environment variables on the server host; do not commit their values. If the value is raw JSON, it must include the `client_email` and `private_key` fields.
5. Redeploy/restart the server. In Admin Settings, enter the configured `DB_BACKUP_KEY` and choose **Export Backup** for a manual download.

When Google Drive is configured, the server automatically creates one backup for the current month at startup if one does not already exist. It then checks on the first day of each month at 02:00 UTC and stores the backup in the configured Drive folder. If a scheduled backup fails, the error is written to the server log; restart the server to retry after fixing the configuration.

An address ending in `@gmail.com` is a Google user account, not the service-account email/private key required for server authentication. Do not set it as `GOOGLE_SERVICE_ACCOUNT_EMAIL`. You can share the Drive folder with that Gmail account for user access, but the server still needs the service-account JSON key from Google Cloud.

Restoring replaces all requests, team members, and push subscriptions in the database. Database JSON backups contain media links, not the underlying media files.
