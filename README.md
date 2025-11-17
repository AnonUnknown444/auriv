# AuLac Minimal Imageboard

This workspace contains a minimal imageboard toy project (front-end + Node.js backend) so you can upload images and view posts.

How to run locally (macOS):

1. Install dependencies:

   npm install

2. Start the server:

   npm start

3. Open http://localhost:3000 in your browser.

Files added/changed:
- `server.js` — Express server with `/api/post` and `/api/posts`, serves uploads and static files.
- `package.json` — scripts & dependencies.
- `data/posts.json` — simple JSON storage for posts.
- `index.html` — updated front-end with upload form.
- `admin.html` — simple admin UI to sign up/login and edit `index.html`.

Notes:
- This is a minimal toy prototype. For production you should add validations, rate-limiting, authentication, image thumbnailing, virus scanning, and store files in a proper storage (S3 or similar).

Admin panel
-----------
You can create a single admin account and edit the site from a simple admin UI at `/admin.html`.

- First visit `http://localhost:3000/admin.html` and sign up (only allowed if no admin exists yet). The signup stores a hashed password in `data/admin.json` and sets a secure HttpOnly cookie.
- After signing up or logging in, you'll be able to view and save the site source (`index.html`) from the admin editor. The server makes a backup of `index.html` before saving.

Security note: This is a minimal prototype admin flow intended for local or small deployments. For production you should secure admin access with HTTPS, stronger session management, CSRF protection, and preferably integrate with a proper user system.
