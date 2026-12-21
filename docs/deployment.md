# FastAPI Project - Deployment

You can deploy the project using Docker Compose to a remote server.

This project expects you to have a Traefik proxy handling communication to the outside world and HTTPS certificates.

You can use CI/CD (continuous integration and continuous deployment) systems to deploy automatically, there are already configurations to do it with GitHub Actions.

But you have to configure a couple things first. 🤓

## Preparation

- Have a remote server ready and available.
- Configure the DNS records of your domain to point to the IP of the server you just created.
- Configure a wildcard subdomain for your domain, so that you can have multiple subdomains for different services, e.g. `*.fastapi-project.example.com`. This will be useful for accessing different components, like `api.fastapi-project.example.com`, `traefik.fastapi-project.example.com`, `adminer.fastapi-project.example.com`, etc. And also for `staging`, like `staging.fastapi-project.example.com`, `adminer.staging.fastapi-project.example.com`, etc.
- Install and configure [Docker](https://docs.docker.com/engine/install/) on the remote server (Docker Engine, not Docker Desktop).

## Public Traefik

We need a Traefik proxy to handle incoming connections and HTTPS certificates.

You need to do these next steps only once.

### Traefik Docker Compose

- Create a remote directory to store your Traefik Docker Compose file:

```bash
mkdir -p /root/code/traefik-net/
```

Copy the Traefik Docker Compose file to your server. You could do it by running the command `rsync` in your local terminal:

```bash
rsync -a docker-compose.traefik.yml root@your-server.example.com:/root/code/traefik-net/
```

### Traefik Public Network

This Traefik will expect a Docker "public network" named `traefik-net` to communicate with your stack(s).

This way, there will be a single public Traefik proxy that handles the communication (HTTP and HTTPS) with the outside world, and then behind that, you could have one or more stacks with different domains, even if they are on the same single server.

To create a Docker "public network" named `traefik-net` run the following command in your remote server:

```bash
docker network create traefik-net
```

### Traefik Environment Variables

The Traefik Docker Compose file expects some environment variables to be set in your terminal before starting it. You can do it by running the following commands in your remote server.

- Create the username for HTTP Basic Auth, e.g.:

```bash
export USERNAME=admin
```

- Create an environment variable with the password for HTTP Basic Auth, e.g.:

```bash
export PASSWORD=changethis
```

- Use openssl to generate the "hashed" version of the password for HTTP Basic Auth and store it in an environment variable:

```bash
export HASHED_PASSWORD=$(openssl passwd -apr1 $PASSWORD)
```

To verify that the hashed password is correct, you can print it:

```bash
echo $HASHED_PASSWORD
```

- Create an environment variable with the domain name for your server, e.g.:

```bash
export DOMAIN=fastapi-project.example.com
```

- Create an environment variable with the email for Let's Encrypt, e.g.:

```bash
export EMAIL=admin@example.com
```

**Note**: you need to set a different email, an email `@example.com` won't work.

### Start the Traefik Docker Compose

Go to the directory where you copied the Traefik Docker Compose file in your remote server:

```bash
cd /root/code/traefik-net/
```

Now with the environment variables set and the `docker-compose.traefik.yml` in place, you can start the Traefik Docker Compose running the following command:

```bash
docker compose -f docker-compose.traefik.yml up -d
```

## Deploy the FastAPI Project

Now that you have Traefik in place you can deploy your FastAPI project with Docker Compose.

**Note**: You might want to jump ahead to the section about Continuous Deployment with GitHub Actions.

## Environment Variables

You need to set some environment variables first.

Set the `ENVIRONMENT`, by default `local` (for development), but when deploying to a server you would put something like `staging` or `production`:

```bash
export ENVIRONMENT=production
```

Set the `DOMAIN`, by default `localhost` (for development), but when deploying you would use your own domain, for example:

```bash
export DOMAIN=fastapi-project.example.com
```

You can set several variables, like:

- `PROJECT_NAME`: The name of the project, used in the API for the docs and emails.
- `STACK_NAME`: The name of the stack used for Docker Compose labels and project name, this should be different for `staging`, `production`, etc. You could use the same domain replacing dots with dashes, e.g. `fastapi-project-example-com` and `staging-fastapi-project-example-com`.
- `TRAEFIK_CERT_RESOLVER`: The Traefik certificate resolver the routers ask for their certificate, `letsencrypt` by default (the HTTP challenge from `docker-compose.traefik.yml`). The HTTP challenge passes through the Cloudflare proxy as long as Cloudflare does not answer port 80 itself ("Always Use HTTPS"); if it does, define a DNS-challenge resolver in Traefik and name it here.
- `FORWARDED_ALLOW_IPS`: The proxies whose `X-Forwarded-For` the backend believes when it works out a caller's address (rate limits, the sign-in list). The default, loopback and the private ranges, covers Traefik in the stack; behind Cloudflare see [below](#behind-cloudflare).
- `BACKEND_CORS_ORIGINS`: A list of allowed CORS origins separated by commas.
- `SMTP_HOST`: The SMTP server host to send emails, this would come from your email provider (E.g. Mailgun, Sparkpost, Sendgrid, etc).
- `SMTP_USER`: The SMTP server user to send emails.
- `SMTP_PASSWORD`: The SMTP server password to send emails.
- `EMAILS_FROM_EMAIL`: The email account to send emails from.
- `POSTGRES_SERVER`: The hostname of the PostgreSQL server. You can leave the default of `db`, provided by the same Docker Compose. You normally wouldn't need to change this unless you are using a third-party provider.
- `POSTGRES_PORT`: The port of the PostgreSQL server. You can leave the default. You normally wouldn't need to change this unless you are using a third-party provider.
- `POSTGRES_PASSWORD`: The Postgres password.
- `POSTGRES_USER`: The Postgres user, you can leave the default.
- `POSTGRES_DB`: The database name to use for this application. You can leave the default of `app`.
- `SENTRY_DSN`: The DSN for Sentry, if you are using it.
- `FRONTEND_HOST`: The public URL of the frontend. Besides the links in emails, the frontend container uses it to rewrite the absolute URLs in its prerendered pages, `sitemap.xml`, `robots.txt` and `llms.txt` (see below).
- `SEARCH_INDEXING`: `true` by default. Set it to `false` for a private deployment and `robots.txt` tells every crawler to stay away.
- `STORAGE_BACKEND`, `COMPOSE_PROFILES` and the `S3_*` variables: where uploaded files go. `.env.example` puts them in the bundled Garage container, served to browsers at `files.<DOMAIN>`; generate its key pair and `GARAGE_RPC_SECRET` as the comment there shows, since the backend refuses to start on the example key. Cloudflare R2 and `postgres` (files in the database) are the alternatives. See [STORAGE.md](STORAGE.md), which also covers moving an existing install's files.
- `LANDING_ENABLED`: `true` by default. Set it to `false` if the deployment only needs the app: `/` then leads to sign-in, or to the dashboard for someone signed in, and the header drops its links into the landing page. Privacy, terms, impressum and the changelog stay reachable.
- `SHARED_LISTS_ENABLED`: `true` by default. Shared lists are public links through which people sign up for shifts without an account; `false` answers every shared-list endpoint with a 404 and hides the feature in the browser; only the page where people already signed up manage their sign-ups stays, since the mails about their shifts link there. `REGISTRATION_MODE` does not gate them, since nobody who signs up through a list gets an account. Anyone can open a list and type any address into it, so set up Turnstile (`TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY`) while the lists are on: outside `ENVIRONMENT=local` the backend warns at start when they are on without it.
- `GUEST_DATA_RETENTION_DAYS`: `30` by default. What someone who signed up through a list typed in is anonymised this many days after their own last shift, and the vouchers they have not redeemed by then expire. The guest pages and mails take the number from the backend. The frontend container gets the same variable (`docker-compose.yml`, `docker-entrypoint.sh`) for the privacy policy, which belongs to no list and so has no API answer carrying the number. Set it once in `.env` and both follow.
- `GUEST_SIGNUPS_PER_ADDRESS_PER_DAY` (20), `GUEST_SIGNUP_EVENTS_PER_ADDRESS_PER_DAY` (3), `GUEST_MAILS_PER_ADDRESS_PER_DAY` (10), `GUEST_MAILS_PER_EVENT_PER_DAY` (1000), `GUEST_MAILS_PER_ORGANISER_PER_DAY` (2000) and `SHARED_LIST_SIGNUPS_PER_LIST_PER_DAY` (500): the daily ceilings on sign-ups through lists and on the mail sent to those guests, counted in the database over the last 24 hours, so erasing a guest or deleting an event does not reset them. `SHARED_LISTS_PER_EVENT` (200) caps the lists of one event. The defaults suit most deployments.

### Search engines and LLM crawlers

The public pages (landing, changelog, terms) are prerendered at build time by
`frontend/scripts/prerender.mjs` in English at `/` and German at `/de/…`, so a
crawler that does not run JavaScript still reads the full page, its FAQ and its
structured data. The build also writes `sitemap.xml`, `robots.txt` and
`llms.txt`. Every other URL is served the empty app shell, `spa.html`. The list
of public pages lives in `frontend/src/lib/seo.ts`; a page added there shows up
in the prerender, the sitemap and `llms.txt` together.

Link previews are 1200×630 cards rendered from the live pages by
`pnpm --prefix frontend generate-og-images`: one per language and page for the
features, guides, use cases and comparison (`frontend/public/og/<locale>/…`),
and `frontend/public/og/wirksam-{en,de}.png` for the landing page, which the
changelog and terms share. They are committed; re-run the script after adding a
page or changing a title, a tagline, a drawing or the theme. A unit test fails
when a page's card is missing.

The runtime switches that change those pages (`SANDBOX_ENABLED`,
`LANDING_ENABLED`) are prerendered in every combination. The container's
entrypoint copies the set matching its environment into place at start, so the
static HTML, the FAQ structured data, the sitemap and `llms.txt` always show
what the running app shows.

## GitHub Actions Environment Variables

There are some environment variables only used by GitHub Actions that you can configure:

- `SMOKESHOW_AUTH_KEY`: Used to handle and publish the code coverage using [Smokeshow](https://github.com/samuelcolvin/smokeshow), follow their instructions to create a (free) Smokeshow key.

### Generate secret keys

Some environment variables in the `.env` file have a default value of `changethis`.

You have to change them with a secret key, to generate secret keys you can run the following command:

```bash
python -c "import secrets; print(secrets.token_urlsafe(32))"
```

Copy the content and use that as password / secret key. And run that again to generate another secure key.

### Deploy with Docker Compose

With the environment variables in place, you can deploy with Docker Compose:

```bash
docker compose -f docker-compose.yml up -d
```

For production you wouldn't want to have the overrides in `docker-compose.override.yml`, that's why we explicitly specify `docker-compose.yml` as the file to use.

## Continuous Deployment (CD)

You can use GitHub Actions to deploy your project automatically. 😎

You can have multiple environment deployments.

There are already two environments configured, `staging` and `production`. 🚀

### Install GitHub Actions Runner

- On your remote server, create a user for your GitHub Actions:

```bash
sudo adduser github
```

- Add Docker permissions to the `github` user:

```bash
sudo usermod -aG docker github
```

- Temporarily switch to the `github` user:

```bash
sudo su - github
```

- Go to the `github` user's home directory:

```bash
cd
```

- [Install a GitHub Action self-hosted runner following the official guide](https://docs.github.com/en/actions/hosting-your-own-runners/managing-self-hosted-runners/adding-self-hosted-runners#adding-a-self-hosted-runner-to-a-repository).

- When asked about labels, add a label for the environment, e.g. `production`. You can also add labels later.

After installing, the guide would tell you to run a command to start the runner. Nevertheless, it would stop once you terminate that process or if your local connection to your server is lost.

To make sure it runs on startup and continues running, you can install it as a service. To do that, exit the `github` user and go back to the `root` user:

```bash
exit
```

After you do it, you will be on the previous user again. And you will be on the previous directory, belonging to that user.

Before being able to go the `github` user directory, you need to become the `root` user (you might already be):

```bash
sudo su
```

- As the `root` user, go to the `actions-runner` directory inside of the `github` user's home directory:

```bash
cd /home/github/actions-runner
```

- Install the self-hosted runner as a service with the user `github`:

```bash
./svc.sh install github
```

- Start the service:

```bash
./svc.sh start
```

- Check the status of the service:

```bash
./svc.sh status
```

You can read more about it in the official guide: [Configuring the self-hosted runner application as a service](https://docs.github.com/en/actions/hosting-your-own-runners/managing-self-hosted-runners/configuring-the-self-hosted-runner-application-as-a-service).

### Set Secrets

On your repository, configure secrets for the environment variables you need, the same ones described above. Follow the [official GitHub guide for setting repository secrets](https://docs.github.com/en/actions/security-guides/using-secrets-in-github-actions#creating-secrets-for-a-repository).

The current Github Actions workflows expect these secrets:

- `DOMAIN_PRODUCTION`
- `DOMAIN_STAGING`
- `STACK_NAME_PRODUCTION`
- `STACK_NAME_STAGING`
- `EMAILS_FROM_EMAIL`
- `POSTGRES_PASSWORD`
- `SMOKESHOW_AUTH_KEY`

## GitHub Action Deployment Workflows

There are GitHub Action workflows in the `.github/workflows` directory already configured for deploying to the environments (GitHub Actions runners with the labels):

- `staging`: after pushing (or merging) to the branch `master`.
- `production`: after publishing a release.

If you need to add extra environments you could use those as a starting point.

### App version

The production workflow (`.github/workflows/deploy-production.yml`) passes the
release tag to the backend image build as `APP_VERSION`:

```yaml
build-args: |
    APP_VERSION=${{ steps.meta.outputs.tag }}
```

`backend/Dockerfile` turns it into the `APP_VERSION` environment variable
(default `dev`), which the superadmin's system block shows
([`ADMIN.md`](ADMIN.md#the-system-block)). With `dev` the backend reports no
version, and the frontend can fall back to its own build version
(`__APP_VERSION__`). An image built
by hand gets the tag with `docker build --build-arg APP_VERSION=v1.2.3 ./backend`.
Leave `APP_VERSION` out of `.env`: the backend service reads that file
(`env_file`), so a value there would replace the tag baked into the image.

## Behind Cloudflare

With the Cloudflare proxy on, every request reaches Traefik from a Cloudflare
server. Cloudflare passes the visitor's address on in `X-Forwarded-For`, but
Traefik drops that header from senders it does not trust and writes the
Cloudflare server's address instead, so the backend would key every rate limit
on a handful of Cloudflare addresses and lock strangers out together.
Cloudflare's ranges ([IPv4](https://www.cloudflare.com/ips-v4),
[IPv6](https://www.cloudflare.com/ips-v6)) have to be trusted in two places:

1. Traefik, on both entrypoints. `docker-compose.traefik.yml` already does this.
   A deploy neither updates Traefik's copy of the file nor restarts it, so after a
   change copy the file to the folder Traefik runs from and run
   `docker compose -f docker-compose.traefik.yml up -d` there.

2. The backend, in `.env`, after the default private ranges:

   ```
   FORWARDED_ALLOW_IPS=127.0.0.1,::1,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,fc00::/7,173.245.48.0/20,103.21.244.0/22,103.22.200.0/22,103.31.4.0/22,141.101.64.0/18,108.162.192.0/18,190.93.240.0/20,188.114.96.0/20,197.234.240.0/22,198.41.128.0/17,162.158.0.0/15,104.16.0.0/13,104.24.0.0/14,172.64.0.0/13,131.0.72.0/22,2400:cb00::/32,2606:4700::/32,2803:f800::/32,2405:b500::/32,2405:8100::/32,2a06:98c0::/29,2c0f:f248::/32
   ```

Without Cloudflare, leave `FORWARDED_ALLOW_IPS` unset. The Traefik lines then don't
change who the backend sees, because it only looks past Cloudflare's ranges if this
variable lists them.

Cloudflare changes the list rarely; when it does, update both.

## URLs

Replace `fastapi-project.example.com` with your domain. The frontend answers on `DOMAIN` itself and the backend on `API_DOMAIN`, which is `api.` plus the domain below. Traefik, Adminer and uploaded files are on subdomains of `DOMAIN`.

### Main Traefik Dashboard

Traefik UI: `https://traefik.fastapi-project.example.com`

### Production

Frontend: `https://fastapi-project.example.com`

Backend API docs: `https://api.fastapi-project.example.com/docs`

Backend API base URL: `https://api.fastapi-project.example.com`

Adminer: `https://adminer.fastapi-project.example.com`

Uploaded files (signed links into the Garage bucket): `https://files.fastapi-project.example.com`

### Staging

Frontend: `https://staging.fastapi-project.example.com`

Backend API docs: `https://api.staging.fastapi-project.example.com/docs`

Backend API base URL: `https://api.staging.fastapi-project.example.com`

Adminer: `https://adminer.staging.fastapi-project.example.com`

Uploaded files (signed links into the Garage bucket): `https://files.staging.fastapi-project.example.com`
