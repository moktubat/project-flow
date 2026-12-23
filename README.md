# ProjectFlow

ProjectFlow is a project management application built with Node.js, MongoDB, Cloudinary, Resend, Google Gemini, and Vercel.

## Prerequisites

Before running the project, make sure you have:

- Node.js (v18 or later recommended)
- npm or yarn
- MongoDB Atlas database
- Cloudinary account
- Resend account
- Google Gemini API key

---

## Installation

Clone the repository:

```bash
git clone https://github.com/your-username/projectflow.git
cd projectflow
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

### Creating the first Super Admin

Nobody can sign up as Super Admin. While the workspace has no users at all, one can be created with the `SETUP_TOKEN` from your `.env`:

```bash
curl -X POST http://localhost:3000/api/auth/register -H "Content-Type: application/json" \
  -d '{"name":"Your Name","username":"yourname","email":"you@example.com","password":"a long password","setupToken":"your SETUP_TOKEN"}'
```

Remove `SETUP_TOKEN` afterwards. Only a Super Admin can make someone else a Super Admin.

> **Important:** Never commit your `.env` file or API keys to GitHub.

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

## Environment Variables Explained

| Variable | Description |
|-----------|-------------|
| `PORT` | Server port |
| `APP_URL` | Public URL of the deployed application |
| `ALLOWED_ORIGINS` | Comma-separated list of CORS origins |
| `SETUP_TOKEN` | One-time initialization token |
| `MONGODB_URI` | MongoDB Atlas connection string |
| `CLOUDINARY_URL` | Cloudinary connection URL |
| `CLOUDINARY_CLOUD_NAME` | Cloudinary cloud name |
| `CLOUDINARY_API_KEY` | Cloudinary API key |
| `CLOUDINARY_API_SECRET` | Cloudinary API secret |
| `RESEND_API_KEY` | API key for sending transactional emails |
| `RESEND_FROM_EMAIL` | Verified sender email address |
| `GEMINI_API_KEY` | Google Gemini API key |
| `NODE_ENV` | Application environment (`development` or `production`) |

---

## Deployment

The application is configured to be deployed on **Vercel**.

Production URL:

```
https://projects-flow.vercel.app
```

Make sure all environment variables are configured in your deployment platform before deploying.

---

## Security

- Do **not** commit API keys or secrets.
- Add `.env` to `.gitignore`.
- Rotate any exposed credentials immediately if they have been shared publicly.
- Use separate credentials for development and production.

---

## Tech Stack

- Node.js
- Express.js
- MongoDB Atlas
- Cloudinary
- Resend
- Google Gemini API
- Vercel

---

## License

This project is licensed under the MIT License.