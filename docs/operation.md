# Operation

## Folders

| Folder | Content |
|---|---|
| `data` | Everything of yours: database, files, keys, logs, backups. Another place: environment variable `WEBEDI_DATA` |
| `node_modules`, `packages/web/dist`, `.runtime` | Can be deleted, the start script makes them again |
| `.update` | The version before the last update. Can be deleted when the new one works |

`WEBEDI_PORT` changes the port. `start.bat --no-browser` starts without opening the browser, `--prepare` only installs.
`WEBEDI_DATABASE` uses PostgreSQL instead of the file, see [Docker and PostgreSQL](docker.md#postgresql-without-docker).

## Office network

*Settings > Network > Allow access from the office network*, then restart. Colleagues open `https://<computer>:4171`.

- The browser warns once, because the certificate was made on this computer. To avoid that, import a certificate of your
  company under *Connections > Certificates* and choose it as server certificate under *Settings > Network*.
- Phones can get to know the certificate and then install the program as an app, see [Phone and tablet](phone.md).
- Only private addresses (10.x, 172.16-31.x, 192.168.x) may come in. Connections from the internet are cut off, even when the
  computer has a public address. Add further networks, for example a VPN, under "More settings".
- Give every person an own user. Viewers can only look, operators do the daily work, administrators change settings.

## Automatic start

**Windows**, when you sign in. Run it in PowerShell and adjust the folder:

```powershell
$dir = 'C:\WebEDI'
Register-ScheduledTask -TaskName 'WebEDI Suite' -Trigger (New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME) `
  -Action (New-ScheduledTaskAction -Execute "$dir\start.bat" -Argument '--no-browser' -WorkingDirectory $dir)
```

Always use the same Windows account. The master key for passwords and private keys is protected with it.

**Linux**, as a systemd service (`/etc/systemd/system/webedi.service`). Run `./start.sh --prepare` once before:

```ini
[Service]
User=webedi
WorkingDirectory=/opt/webedi
ExecStart=/opt/webedi/start.sh --no-browser
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

On Linux and macOS the master key is a file that only its owner can read (`data/master.key`). Protect the account and the disk.

## Backup

*Settings > Backup* makes one file with everything, including certificates and passwords, encrypted with a password you
choose. Without that password nobody can open it, not even you. Keep it outside this computer.

In addition the program copies its database to `data/backups` every day and keeps seven copies. They help after a mistake, not
after a disk failure.

**Restore** replaces the current data, which is moved aside to `data/before-restore-…` and not deleted. Labels and documents
printed after the backup have numbers the restored program does not know: set the next numbers under *Settings > Numbers*
before you print, because a label number must never appear twice.

## Update

*About > Update* installs the newest version from [GitHub](https://github.com/ubden/ediwebsuite/releases). Only administrators can do that. The program is away for
some seconds, or for a minute or two when packages of others have changed. No message comes in or goes out meanwhile.

- Before anything else the database is copied to `data/backups/before-update-…`.
- The archive has to come over HTTPS, and its SHA-256 checksum has to be the one that GitHub names. Otherwise nothing is changed.
- Only files of the program are replaced. `data`, `.runtime`, `.env` and files of your own in the main folder stay. Your own changes
  inside `packages`, `docs`, `samples` or `scripts` do not, they are in `.update/previous` until the next update.
- When the new version does not start, the old one comes back by itself. If the new version had already changed the database, the copy
  is put back too, and the changed one is kept in `data/before-rollback-…`. The log in `data/logs` says what was wrong.
- After a power cut in the middle, the next start finishes the update or takes it back.

**Without the button**, for example when the program runs without the start file: stop it, unpack the new version over the folder, start again.
A folder made with `git clone` is updated with `git pull`. The database is adapted by itself. Going back to an older version by hand needs
the copy in `data/backups`.

**Without internet access**, set `WEBEDI_UPDATE_API` to an address in your own network that answers like
`https://api.github.com` at `/repos/ubden/ediwebsuite/releases/latest`. It has to use HTTPS.

## What the program sends to the internet

Nothing about you or your messages, except over the connections you set up yourself.

| When | Where | What |
|---|---|---|
| Once a day, can be switched off under *Settings > General* | api.github.com | A question for the newest version. GitHub sees the IP address, like every website |
| Update by an administrator | github.com | Download of the new version |
| First start, and updates with other packages | registry.npmjs.org | Download of the packages |
| Only when Node.js is missing and you agree | nodejs.org | Download of Node.js |

## Moving to another computer

Copying `data` is not enough on Windows, because the master key belongs to the account. Make a backup, install the program
there, go through the setup and restore the backup.

## Deleting old data

*Settings > General > Keep messages for* deletes old messages after a number of months, 0 keeps them for ever. Ask your tax adviser
how long you have to keep them.
