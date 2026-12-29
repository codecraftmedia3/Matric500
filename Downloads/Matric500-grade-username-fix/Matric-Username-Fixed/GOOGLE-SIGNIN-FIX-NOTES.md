# Google sign-in troubleshooting and patch notes

## Code changes

- `server.js`: sets `Referrer-Policy: no-referrer-when-downgrade` outside production for local HTTP testing, as required by Google's current Identity Services setup guidance. Production uses `strict-origin-when-cross-origin`.
- `server.js`: keeps `Cross-Origin-Opener-Policy: same-origin-allow-popups`, which is the required popup policy when FedCM is disabled.
- `login.js`: checks that Google returned an ID credential before calling the backend. It logs only the backend status and safe error code, never the credential.
- `auth.js`: logs safe verification-error metadata (name/code/status) when Google token verification fails, never the ID token.

## Required Google Cloud Console configuration

The application code cannot authorise an origin in Google's project. In the Google Cloud Console, select the OAuth **Web application** client whose ID is the same as the one returned by `/api/config` and shown in the browser's GSI request. Add these under **Authorized JavaScript origins**:

```text
http://localhost
http://localhost:3000
```

If you access the site using `http://127.0.0.1:3000`, add `http://127.0.0.1` and `http://127.0.0.1:3000` as well. Origins must match the browser address exactly; do not add a path such as `/login.html` or an API route.

The current frontend uses Google's JavaScript credential callback and posts the ID token to `/api/auth/google`; it does not use an OAuth redirect URI.

## Local restart and verification

1. Stop the existing Node server with Ctrl+C. Ensure only one process is listening on port 3000.
2. Make sure `.env` has the same Web application Client ID used by this project:
   `GOOGLE_CLIENT_ID=your-web-client-id.apps.googleusercontent.com`
3. Restart using `npm start`.
4. In PowerShell, check response headers with:
   `curl.exe -I http://localhost:3000/login.html`
   Expected development header: `Referrer-Policy: no-referrer-when-downgrade`.
   Also confirm `Cross-Origin-Opener-Policy: same-origin-allow-popups`.
5. Reload the login page and retry Google sign-in.
6. If `/api/auth/google` still returns 401, open DevTools → Network → that request → Response. `invalid_google_token` means token verification failed; `email_not_verified` means the Google account email was not verified. Check the server console for the safe verification metadata.

A Google 400 from the GSI button iframe with `The given origin is not allowed for the given client ID` remains a Google Cloud OAuth-origin configuration issue until the exact origin is saved on the correct Web client.
