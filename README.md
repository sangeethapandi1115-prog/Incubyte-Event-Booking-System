# Incubyte Event Ticket Booking — Simple Upload Version

This version has one backend source file and one frontend source file so they can be uploaded individually on GitHub.

## Files
- `backend.js` — Express API, SQLite database initialization, authentication, events and bookings.
- `frontend.html` — complete browser interface.
- `package.json` — backend dependencies and start script.

## Run
Install Node.js 20+.
Open a terminal in this folder and run:

```bash
npm install
npm start
```

Open http://localhost:5000

Demo user: `user@eventapp.com` / `User123!`
Demo admin: `admin@eventapp.com` / `Admin123!`

The database is created automatically in `data/events.sqlite`.

For a real deployment, set a strong `JWT_SECRET`. Demo credentials are for local testing only.
