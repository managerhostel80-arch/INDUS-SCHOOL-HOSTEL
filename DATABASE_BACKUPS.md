# Database backups

The server creates one JSON database backup per UTC calendar month in `server/backups` by default. Set `DB_BACKUP_DIRECTORY` to change the destination; relative paths are resolved from the server directory, and absolute paths are supported. The scheduler checks for the current month's backup at server startup, then runs at 02:00 UTC on the first day of each month. If a backup fails, it retries daily and logs the error.

## Hosted deployments

Hosted server disks may be temporary. Render's filesystem is ephemeral unless a persistent disk is mounted. Attach a persistent disk to the backend service and set `DB_BACKUP_DIRECTORY` to a directory on its mount path (for example, `/var/data/backups`). Setting the variable alone does not make storage persistent; without a mounted disk, backups can be lost when the service restarts or redeploys. Render services that spin down also cannot run timers while stopped, so use an always-on backend for dependable scheduling. The backend logs a warning on Render when no backup directory is configured.

## Manual backup and restore

In Admin Settings, enter the server's `DB_BACKUP_KEY` and select **Export Backup** to download a backup to the device you're using. Use **Restore Backup** to restore a previously downloaded JSON backup; restoring replaces the current requests, team members, and push subscriptions.

Database backups contain media links, not the underlying uploaded media files. Store backup files securely because they may contain personal information.
