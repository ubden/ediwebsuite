# Docker and PostgreSQL

**You do not need this page to use the program.** `start.bat` or `start.sh` and the database file in the folder `data` are enough for one office.
This is for those who have a server and want to run the program there. It is the same program with the same pages.

| | Start file | Docker |
|---|---|---|
| For | One computer, on request the office network | A server that is always on |
| Database | SQLite, a file in `data` | PostgreSQL, or SQLite |
| HTTPS | Certificate made by the program | Real certificate, fetched by itself |
| Update | Button on the page *About* | Two commands |

## Start with PostgreSQL

You need [Docker](https://docs.docker.com/engine/install/) with Compose. The files are in the folder `docker` of
[the archive](https://github.com/ubden/ediwebsuite/releases/latest).

```sh
cd docker
cp .env.example .env          # then write a password into POSTGRES_PASSWORD
docker compose up -d
docker compose logs web       # shows the code for the first account
```

Open `http://localhost:4170` and enter the code in the setup. Without it, whoever finds the address first could make the first
administrator. The code is only asked for until there is an account.

## A name and HTTPS

As it is, only the server itself can open the program. For colleagues and [phones](phone.md) set these in `.env`, then run `docker compose up -d` again:

```sh
COMPOSE_PROFILES=https
WEBEDI_URL=https://edi.example.com
```

The name has to lead to the server, and the ports 80 and 443 have to be free. [Caddy](https://caddyserver.com) then gets a certificate and renews it.

- **No access from the internet:** set `WEBEDI_HTTPS_OPTIONS=--internal-certs` too. Caddy makes its own certificate, which every device has to
  trust once. `docker compose cp https:/data/caddy/pki/authorities/local/root.crt .` gets the file for that.
- **You already have a web server** such as nginx: leave `COMPOSE_PROFILES` out, set only `WEBEDI_URL`, and pass everything on to
  `127.0.0.1:4170` with the original `Host` and with `X-Forwarded-For` and `X-Forwarded-Proto`.
- The program answers only to the names in `WEBEDI_URL`. Several are separated by commas (only with a web server of your own).
- Everybody who can open the address sees the sign-in page. If only your company uses the program, keep it in your network or behind a VPN.

## When partners connect to you

AS2 and OFTP2 are switched on under *Settings > Network*. In `.env` you decide who reaches the ports:

```sh
WEBEDI_AS2=0.0.0.0:4180
WEBEDI_OFTP2=0.0.0.0:6619
```

Leave the port numbers in the settings of the program at 4180 and 6619. **Docker opens published ports past `ufw`**, so limit the
callers in the firewall in front of the server.

## Backup

*Settings > Backup* works as always and contains everything, also with PostgreSQL. A backup fits both databases: with it you move from the
start file to the server and back. On the new installation go through the setup and restore the file.

The volume `data` holds the files, the keys and the nightly copies of the database, the volume `database` holds PostgreSQL. **Both belong
together.** Without the file `master.key` in `data` the stored passwords and private keys cannot be read. `docker compose down -v` deletes both.

## Update

Make a backup, then:

```sh
docker compose pull
docker compose up -d
```

The program adapts the database by itself and first writes a copy to `backups/before-update-…` in the volume `data`. It does not go
back by itself as the start file does. An older version refuses a database that a newer one has changed: to go back, set `WEBEDI_VERSION` to the
old number, start with empty volumes and restore the backup.

Do not change the number behind `postgres:` in `compose.yaml`. PostgreSQL cannot read the files of another major version.

## Without PostgreSQL

One container with SQLite is enough for most:

```sh
docker run -d --name webedi --restart unless-stopped -p 127.0.0.1:4170:4170 -v webedi:/data ghcr.io/ubden/ediwebsuite
docker logs webedi
```

## PostgreSQL without Docker

The program that you start with `start.bat` or `start.sh` can use PostgreSQL too, version 15 or newer. The database has to be empty and use UTF8, and the
user has to be allowed to create a schema. Set these before the start:

```powershell
$env:WEBEDI_DATABASE = 'postgres://webedi@db.example.com/webedi?sslmode=verify-full'
$env:PGPASSWORD = '…'
.\start.bat
```

If there is already a database file in `data`, its content is taken over at the first start. The file itself is kept as `data/backups/before-postgres-…`.

- The database should be near, best in the same network. The program asks many small questions.
- One program per database. A second one does not start and says so in the log.
- When the database is away, the pages say so and nothing is received or sent. Everything continues when it is back.

## Settings of the container

| Variable | Meaning |
|---|---|
| `WEBEDI_URL` | Addresses the program answers to |
| `WEBEDI_DATABASE` | `postgres://user@server/database`. Empty: SQLite in `/data` |
| `PGPASSWORD` | Password of the database |
| `WEBEDI_SETUP_CODE` | Your own code for the first account. Empty: a new one in the log at every start |
| `TZ` | Time zone, for example `Europe/Berlin` |

The program runs without administrator rights, writes only to `/data`, and the rest of the container can be read-only.
To make the image yourself: `docker compose build` in a copy of the repository.
