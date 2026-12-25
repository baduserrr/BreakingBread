# Split Bill

Self-hosted bill splitting for groups.

- Several shops per bill, each with its own payer
- Service, tax, delivery and admin fees, discounts and rounding
- Settle up with the fewest transfers or person to person
- Local accounts or LLDAP sign-in; bills are private to each account
- Works on phone and desktop

## Install

GitHub builds the image on every push to `main` (see the Actions tab).
Your server only needs `docker-compose.yml`.

**Private repo, once:** create a GitHub token (Settings, Developer settings,
Personal access tokens, classic) with only `read:packages`. In Portainer:
Registries, Add registry, Custom, URL `ghcr.io`, your GitHub name, the token.
Command line: `docker login ghcr.io -u YOUR_NAME`.

**Portainer:** Stacks, Add stack, name it `splitbill`, paste
`docker-compose.yml`, add the variables from `example.env`, deploy.

**Command line:** put `docker-compose.yml` and `.env` (from `example.env`) in a
folder, then `docker compose up -d`.

Set `IMAGE` (lowercase), and change `ADMIN_PASSWORD`
(10+ characters, avoid `$`).

## Variables

`PORT` host port. `BASE_PATH` empty or `/splitbill`. `COOKIE_SECURE=false` only
for testing over plain HTTP. The port is open on all interfaces (bypasses UFW).

## Hashed admin password

Run `docker run --rm -it splitbill:test node hash.js` (use your image name),
type the password, and set the output as `ADMIN_PASSWORD_HASH`.
Then remove `ADMIN_PASSWORD`.

Or with Python:

    python3 -c 'import hashlib,secrets,getpass; s=secrets.token_hex(16); print(s+":"+hashlib.scrypt(getpass.getpass().encode(), salt=s.encode(), n=16384, r=8, p=1, dklen=64).hex())'

## Change the look and names

Files are in `app/public`: `index.html` (names and labels), `style.css` (colors
at the top), `app.js` (logic and messages). Keep the `id` attributes, and don't
add inline scripts or `style=` attributes: the security policy blocks them.
To change without rebuilding, copy a file into `APP_DIR/data/custom/`, restart
once, edit it there and reload. Such a copy also hides later updates to that file.

## Logs

Portainer: open the container, then Logs. Set `LOG_LEVEL=debug` to see every request.

## LLDAP

Create group `splitbill` and a user in `lldap_strict_readonly`. With LLDAP's
port 3890 published, set `LDAP_URL=ldap://SERVER_IP:3890`, `LDAP_BASE_DN`,
`LDAP_BIND_DN`, `LDAP_BIND_PASSWORD` and keep `LDAP_GROUP` set.

## Reverse proxy (on the host)

Nginx, for `/splitbill/` (use `location /` for the root):

    location /splitbill/ {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }

Caddy: `handle /splitbill/* { reverse_proxy 127.0.0.1:3000 }`, or just
`reverse_proxy 127.0.0.1:3000` for the root.

## Back up and update

All data is one file, `APP_DIR/data/splitbill.db` (default `/opt/splitbill`).
Stop the stack, copy the `data` folder, start it again.

To update: push to `main`, wait for the Action to finish, then redeploy the
stack with "Re-pull image" turned on.

## License

MIT, see [LICENSE](LICENSE).
