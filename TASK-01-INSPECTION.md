PREMIUM COLLECTIONS — TASK 01: PROJECT INSPECTION

You are working on Premium Collections, a mobile-first live-shopping web application for a Ghanaian clothing business.

Read the complete "CLAUDE.md" file in the project root before doing anything.

Objective

Inspect the existing project so we understand its current state before creating the folder structure or implementing features.

Instructions

1. Read and follow the permanent requirements in "CLAUDE.md".
2. Inspect the entire existing project structure, including files and folders visible in the project.
3. Identify the current framework, programming languages, installed dependencies and configuration files, if any.
4. Identify whether this is an empty project, an existing application or a partially configured project.
5. Check for existing code that should be preserved.
6. Identify missing foundations required for our proposed React, TypeScript and Vite application.
7. Identify any technical conflicts, duplicate files, configuration problems or potential risks.
8. Recommend a clean, maintainable folder structure for Premium Collections, explaining the responsibility of each major folder.
9. Separate what already exists from what still needs to be created.

Strict restrictions

- DO NOT create any files or folders.
- DO NOT edit, rename or delete anything.
- DO NOT install packages or dependencies.
- DO NOT run commands that modify the project.
- DO NOT start building the application.
- DO NOT skip reading "CLAUDE.md".
- DO NOT assume the project is empty.

Required completion report

Return a report containing:

1. Project status.
2. Existing files and folders.
3. Current technologies and dependencies.
4. Problems or risks discovered.
5. Recommended folder and file structure.
6. Exact next steps you recommend.

Stop after producing the report. Wait for my explicit approval before making any changes.
PREMIUM COLLECTIONS — TASK 02: CREATE THE PROJECT STRUCTURE

Project context

We are building Premium Collections, a mobile-first live-shopping web application for a Ghanaian clothing business.

The application will allow customers to watch an embedded YouTube Live broadcast, enter a display name, comment, react, view pinned announcements and submit purchase requests.

There will be two administrative dashboards:

1. Business-owner dashboard — for managing live sessions, comments, announcements and customer purchase requests.
2. Developer dashboard — for managing the application, business account, configuration and technical administration.

The application is planned with React, TypeScript and Vite, with Supabase as the proposed backend and YouTube Live as the video provider.

Read the permanent project instructions in "CLAUDE.md" before proceeding.

Task objective

Create a clean, organized folder and file structure for the Premium Collections application in the VS Code Explorer.

This task is strictly about establishing the project foundation. Do not build the actual interfaces or business functionality yet.

Instructions

1. Verify the project instructions

- Read "CLAUDE.md".
- If only "claude.md" exists, check its contents and confirm whether it contains the complete permanent project requirements.
- Do not overwrite or delete either file.
- Report any uncertainty before proceeding.

2. Initialize the application

- Initialize a React + TypeScript + Vite application in the existing project root.
- Use the existing project directory. Do not create another nested project directory.
- Use npm as the package manager.
- Preserve the existing project instructions file.
- Install only the dependencies required for the initial application foundation.

3. Create the following folder structure

src/
├── app/
├── assets/
├── components/
│   ├── layout/
│   └── ui/
├── features/
│   ├── customer/
│   ├── live-stream/
│   ├── comments/
│   ├── reactions/
│   ├── announcements/
│   ├── purchase-requests/
│   ├── business-dashboard/
│   └── developer-dashboard/
├── hooks/
├── lib/
├── services/
├── styles/
└── types/

public/
tests/

4. Create the necessary starter files

Use the Vite React TypeScript starter files and organize them appropriately.

The initial project should include the required configuration files, such as:

- "package.json"
- "index.html"
- "vite.config.ts"
- "tsconfig.json"
- "tsconfig.app.json"
- "tsconfig.node.json"
- "eslint.config.js"
- ".gitignore"

Inside "src/", establish the basic application entry files:

- "main.tsx"
- "App.tsx"
- "vite-env.d.ts"
- "styles/index.css"

Do not create empty files everywhere unnecessarily. Only create additional files when they serve a clear foundation purpose.

5. Establish basic application startup

- Ensure the React application can start.
- Add a minimal temporary startup screen identifying the project as Premium Collections.
- Do not design the actual customer interface yet.
- Do not create dashboard interfaces yet.
- Do not connect Supabase or YouTube yet.

6. Verify the result

Run the appropriate checks:

- Confirm the project dependencies install successfully.
- Confirm the TypeScript checks pass.
- Confirm the Vite production build succeeds.
- Confirm the development server can start.

Report any failed checks honestly.

Strict restrictions

- Do not build the actual application features.
- Do not create fake customer data.
- Do not create fake dashboards.
- Do not connect external services.
- Do not add unnecessary dependencies.
- Do not create a shopping cart or checkout system unless the permanent requirements explicitly authorize it.
- Do not delete "CLAUDE.md" or existing project instructions.
- Do not proceed to the next development task independently.

Completion report

When finished, report:

1. All folders created.
2. All files created.
3. Dependencies installed.
4. Existing files preserved.
5. TypeScript check result.
6. Production build result.
7. Development server result.
8. Any remaining issues.

Stop and wait for approval before starting another task.
