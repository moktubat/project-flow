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