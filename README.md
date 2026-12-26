# Breaking Bread

A self-hosted bill splitting web app.

> Disclaimer: this is AI slop, created using Claude AI. It has not had an
> independent security review. Use it at your own risk.

## Features

- Several merchants per bill, each with its own payer
- Items shared by any of the members
- Service, tax and discount as a percentage or a total
- Other fees, flat discount and rounded total
- Reconciliation: **Consolidated** (fewest transfers) or **Overbooking**
  (netted person to person), with a copyable summary
- Sign-in with a local admin and users, or with LLDAP
- Saved bills are private to each account
- IDR, USD and JPY

## Deploy with Portainer

1. Create the Docker network, once: `docker network create breakingbread_network`
2. Portainer: Stacks, Add stack, Repository. Enter the repository URL (and a
   token if private), compose path `docker-compose.yml`.
3. Add the variables from `example.env`, set `ADMIN_PASSWORD`, deploy.

To update, push your changes and redeploy the stack so the image is rebuilt.

## Variables

| Name | Default | Meaning |
|---|---|---|
| `ADMIN_USER` | `admin` | Local admin name |
| `ADMIN_PASSWORD` | | 10+ characters, or use the hash below |
| `ADMIN_PASSWORD_HASH` | | Replaces `ADMIN_PASSWORD` |
| `PORT` | `3000` | Port on the host |
| `BASE_PATH` | empty | For example `/splitbill` |
| `COOKIE_SECURE` | `true` | `false` only for testing over plain HTTP |
| `APP_DIR` | `/opt/splitbill` | Data is kept in `APP_DIR/data` |
| `INTERNAL_NETWORK` | `breakingbread_network` | Existing Docker network |
| `IMAGE` | `breakingbread:latest` | Name of the built image |
| `CPU_SIZE`, `RAM_SIZE` | `1`, `512m` | Container limits |
| `PUID`, `PGID` | `1000` | Owner of the data files |
| `TZ` | `Asia/Jakarta` | Time zone |
| `LOG_LEVEL` | `info` | `debug` logs every request |
| `LDAP_*` | | See LLDAP |

## Password hash

    python3 -c 'import hashlib,secrets,getpass; s=secrets.token_hex(16); print(s+":"+hashlib.scrypt(getpass.getpass().encode(), salt=s.encode(), n=16384, r=8, p=1, dklen=64).hex())'

## LLDAP

Create a group (default `splitbill`) with your users, and a service user in
`lldap_strict_readonly`. Set `LDAP_URL`, `LDAP_BASE_DN`, `LDAP_BIND_DN`,
`LDAP_BIND_PASSWORD` and `LDAP_GROUP`. If LLDAP is on the same Docker network,
use `ldap://CONTAINER_NAME:3890`. With `LDAP_URL` set, local accounts are off.

## Reverse proxy

Nginx on the host, at `/splitbill/` (set `BASE_PATH=/splitbill`):

    location /splitbill/ {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }

Use `location /` for a domain root. If Nginx runs in Docker on the same
network, use `proxy_pass http://breakingbread:3000;`.

## Editing the look

- `app/public/index.html`: names and labels
- `app/public/style.css`: colors and sizes at the top
- `app/public/app.js`: logic and messages
- `app/public/dropdown.js`: the styled dropdowns

Keep the `id` attributes and the `hidden` attributes. Inline scripts and
`style=` attributes are blocked by the security policy. Files placed in
`APP_DIR/data/custom/` override these without a rebuild (restart once).

## Backup

Stop the stack and copy `APP_DIR/data`. The database is `splitbill.db`.

## License

MIT, see [LICENSE](LICENSE).
