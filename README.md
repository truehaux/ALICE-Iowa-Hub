# Iowa ALICE Resource Hub

One place for Local United Way staff across Iowa to find, understand and use ALICE resources. Maintained by United Way of East Central Iowa.

The site itself is `iowa-alice-hub/index.html`. `server.js` serves it behind a shared password.

## How the password works

- `server.js` is a small Node.js server with **no dependencies**. It asks every visitor for a username and password (HTTP Basic Auth) before showing anything.
- The password comes from the `HUB_PASSWORD` environment variable on Render. It is **never stored in this repository**.
- **Fails closed:** if `HUB_PASSWORD` is missing, the site refuses every request instead of going public.
- **Username:** any username works unless you also set `HUB_USER`.
- **Lockout:** after 10 wrong passwords from one address within 15 minutes, that address is blocked for 15 minutes. The count resets when the service restarts.
- `/healthz` answers "ok" without a password so Render can check the service is up. It shows nothing from the site.
- Only files inside `iowa-alice-hub/` are served. `server.js`, `render.yaml` and the root `index.html` are not reachable.

## Set up on Render (one time)

1. In Render, choose **New > Blueprint** and connect this repository. Render reads `render.yaml` and creates a **web service** named `alice-iowa-hub-secure` on the free plan.
2. When Render asks for `HUB_PASSWORD`, enter the shared password. Leave `HUB_USER` blank unless you want a required username.
3. Click **Apply**. The site will be at `https://alice-iowa-hub-secure.onrender.com` (Render shows the exact address).
4. **Turn off the old public site.** The existing static site (`alice-iowa-hub.onrender.com`) is still public until you suspend or delete it: open it in Render, then **Settings > Suspend Service** (or **Delete**).

Optional: to keep the old address, delete the old static site first, then rename the new service to `alice-iowa-hub` under **Settings > Name**. Render may still assign a different `.onrender.com` address if the old one is not released; a custom domain avoids that.

## Change the password

Render > the service > **Environment** > edit `HUB_PASSWORD` > **Save Changes**. Render restarts the service with the new password. Tell users the new password through a private channel, not email lists or this repo.

## Updating the site

Replace `iowa-alice-hub/index.html` and commit to `main`. Render redeploys automatically.

## Good to know

- **Free plan sleep:** free web services spin down after about 15 minutes without visitors. The next visit takes up to about a minute to wake up. A paid instance stays awake.
- **Shared password:** everyone uses the same password, so there is no per-person access or audit trail. Change it when staff leave.
- **Browsers remember it:** after signing in, a browser keeps sending the password until it is fully closed. On shared computers, close the browser when done.
- **Linked files are separate:** the hub links to Google Drive. Drive files keep their own sharing settings; this password does not protect them.

## Run it locally

```
HUB_PASSWORD=test node server.js
```

Then open http://localhost:10000 and sign in with any username and the password `test`.
