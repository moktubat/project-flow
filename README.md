# ProjectFlow

ProjectFlow is a web application for planning projects and tracking the work in them. Teams share projects, tasks, comments, files and hours, in workspaces that are kept apart from each other.

## Features

- Projects with stages, dates, members, files, a cover image and a health status that explains itself
- Tasks as a list or a Kanban board with drag and drop, with subtasks, blockers, assignees, comments and images
- Time tracking and a burndown chart
- Teams, roles, invitations and approval of new members
- Organizations and workspaces, with separate data for each workspace
- Notifications in the app and by email, and password reset by email
- Search, CSV export, trash with restore, and an activity log
- Optional AI help with writing descriptions (Google Gemini)

## Prerequisites

- Node.js v20 or later, with npm
- A MongoDB database, such as a free MongoDB Atlas cluster. You can try the app without one.
- Optional: a Cloudinary account for file uploads, a Gmail account for sending email, and a Google Gemini API key for the AI help

---

## Installation

Clone the repository:

```bash
git clone https://github.com/moktubat/ProjectFlow.git
cd ProjectFlow
```

Install dependencies:

```bash
npm install
```

---

## Environment Variables

Copy `.env.example` to `.env` and fill in your own values. The file explains each one.

```bash
cp .env.example .env
```

Everything can stay as it is for a first try, except `SETUP_TOKEN`, which you need to create the first account.

### Creating the first Super Admin

There is no default account and no default password.

Nobody can sign up as Super Admin. While the workspace has no users at all, one can be created with the `SETUP_TOKEN` from your `.env`:

```bash
curl -X POST http://localhost:3000/api/auth/register -H "Content-Type: application/json" \
  -d '{"name":"Your Name","username":"yourname","email":"you@example.com","password":"a long password","setupToken":"your SETUP_TOKEN"}'
```

Remove `SETUP_TOKEN` afterwards. Only a Super Admin can make someone else a Super Admin.

> **Important:** Never commit your `.env` file or API keys to GitHub.

---

## Database

**MongoDB (recommended, and needed in production)**

1. Create a free cluster on [MongoDB Atlas](https://www.mongodb.com/atlas) and a database user with a strong password.
2. Under Network Access, allow the address of your computer. Vercel has no fixed addresses, so a site there needs access from anywhere, protected by that password.
3. Copy the connection string to `MONGODB_URI` in `.env`, with your user, password and a database name.

The collections are created when the app first needs them.

**Without MongoDB, for trying the app out**

Leave `MONGODB_URI` empty. The app creates `server/store.json` and keeps its data there. That file holds accounts and password hashes, so Git ignores it: never commit or share it. Do not use it in production, because Vercel does not keep files.

---

## Running the Application

Start the development server:

```bash
npm run dev
```

Build the application:

```bash
npm run build
```

Start the production server:

```bash
npm start
```

---

Run the tests. They use a temporary database, never the one in your `.env`:

```bash
npm test
```

---

## Project Stages, Health and Finish Dates

- **Stages:** a project is in Planning, Active, On hold or Completed. Anyone who can manage the project can change its stage.
- **Health:** worked out from the project's dates and tasks, and always shown with its reason on the project page. *Overdue* means the end date has passed. *At risk* means a task is overdue, or the share of finished tasks is more than 25 points behind the share of time that has passed.
- **Finish dates:** the server records every status change of a task, with the time and the person. The burndown chart uses these records. Tasks finished before this was added have no finish date, so the chart leaves them out and says so.

---

## Workspaces and Organizations

- A **workspace** has its own projects, tasks, teams, members, invitations, notifications, files, trash and activity log. Nothing is shared between workspaces.
- An **organization** groups workspaces. Its owners and admins create, rename and delete workspaces and add people to them. Only owners change organization roles, and there is always at least one owner.
- The role someone has (super admin, developer and so on) counts for one workspace only. The same person can be an admin in one and a junior in another.
- Change workspace from the top bar, or from the **Workspaces** page on a phone. Each browser tab can show a different one.
- To bring someone in, create an invitation on the **Members** page. People who already have an account sign in from the same link to join.
- People who register without an invitation wait for approval in the main workspace.
- Only owners of the first organization can create more organizations.
- **Activity log** (admins only) shows work on projects and tasks, and sign-ins, role changes and deletions.

**Upgrading:** the first start creates "My organization" with a "Main workspace" and places all existing records and accounts in it. Super admins become organization owners. Nothing is deleted. Make a database backup first.

**For developers:** `server/tenant.ts` limits every database query to the open workspace. A query made without choosing one fails instead of returning data. Requests name their workspace in the `X-Workspace-Id` header, and the server checks membership every time.

## Email and Password Reset

Email goes through an SMTP account. A free Gmail account is enough: Google allows about 500 messages a day.

1. Turn on [2-Step Verification](https://myaccount.google.com/signinoptions/two-step-verification) for the Google account.
2. Create an [App Password](https://myaccount.google.com/apppasswords) named ProjectFlow. Google shows 16 letters, once.
3. Put the address in `SMTP_USER` and `MAIL_FROM`, and the 16 letters in `SMTP_PASS`.
4. Run `npm run email:test`. It signs in, sends one message and says what went wrong if it fails.
5. Restart the server. It says at the start whether email works.

Links in emails begin with `APP_URL`. A reset link works once, for 30 minutes, and one account gets at most one link a minute. The page always gives the same answer, so nobody can find out which addresses have an account. The reason for a failed email is in the server log, on the lines that start with `[EMAIL]`.

## Environment Variables Explained

| Variable | Description |
|-----------|-------------|
| `PORT` | Server port |
| `APP_URL` | Public URL of the deployed application |
| `ALLOWED_ORIGINS` | Comma-separated list of CORS origins |
| `SETUP_TOKEN` | Needed once, to create the first Super Admin |
| `TRUST_PROXY` | How many proxies stand in front of the server, `0` without one. Vercel sets this itself |
| `MONGODB_URI` | MongoDB Atlas connection string |
| `CLOUDINARY_URL` | Cloudinary connection URL |
| `CLOUDINARY_CLOUD_NAME` | Cloudinary cloud name |
| `CLOUDINARY_API_KEY` | Cloudinary API key |
| `CLOUDINARY_API_SECRET` | Cloudinary API secret |
| `SMTP_HOST` | Mail server, `smtp.gmail.com` for Gmail |
| `SMTP_PORT` | `465` (SSL) or `587` (STARTTLS) |
| `SMTP_SECURE` | `true` for port 465, `false` for port 587 |
| `SMTP_USER` | Full Gmail address |
| `SMTP_PASS` | Google App Password, not the normal password |
| `MAIL_FROM` | Sender address, the same Gmail address |
| `EMAIL_TEST_TO` | Who gets the message of `npm run email:test` (optional) |
| `GEMINI_API_KEY` | Google Gemini API key |
| `NODE_ENV` | `development` on your computer. Leave it out on Vercel, or set it to `production` |

---

## Deployment

The repository is ready for **Vercel**:

1. Import the repository in Vercel.
2. Add the variables above under **Settings → Environment Variables**. `.env` is never uploaded. Leave out `PORT`, `TRUST_PROXY` and `NODE_ENV`.
3. Set `APP_URL` and `ALLOWED_ORIGINS` to the public `https://` address of your site.
4. Deploy, create the first Super Admin, then remove `SETUP_TOKEN` and deploy again.

On your own server, run `npm run build` and `npm start` with `NODE_ENV=production`, behind a proxy that provides HTTPS. Set `TRUST_PROXY` to the number of proxies.

---

## Security

- Do **not** commit API keys or secrets.
- `.env` and `server/store.json` are ignored by Git. Keep it that way.
- Rotate any exposed credentials immediately if they have been shared publicly.
- Use separate credentials for development and production.
- Found a security problem? Please report it privately through the **Security** tab on GitHub, not in a public issue.

---

## Tech Stack

- **Front end:** React, TypeScript, Vite, Tailwind CSS, Zustand, TanStack Query
- **Server:** Node.js, Express
- **Data:** MongoDB with Mongoose
- **Optional services:** Cloudinary (files), Nodemailer with SMTP (email), Google Gemini (AI)
- **Hosting:** Vercel, or any server with Node.js

---

## Contributing

1. Open an issue first for anything larger than a small fix.
2. Fork the repository and create a branch.
3. Make the change, with a test for new behaviour.
4. Run `npm run lint`, `npm test` and `npm run build`. All three must pass.
5. Open a pull request that says what changed and why.

Use invented data in tests, issues and screenshots. Never include real names, addresses or keys.

---

## License

ProjectFlow is released under the [MIT License](LICENSE). The DM Sans font has [its own license](src/assets/fonts/DM-Sans-LICENSE.txt).
