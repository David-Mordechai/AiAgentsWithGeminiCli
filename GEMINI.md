# Project Context: AiAgentsWithGeminiCli

## Project Overview
**AiAgentsWithGeminiCli** is a Single Page Application (SPA) built with Vue 3, Vite, and Tailwind CSS. It demonstrates a client-side "Agentic" system using a webcam feed.

### Core Features
- **Webcam Feed:** Real-time video streaming using the browser's `MediaDevices` API.
- **Motion Detection Agent:** A dedicated `MotionDetector` class that analyzes video frames using pixel-difference logic to detect movement.
- **Dashboard UI:** A modern, dark-themed dashboard displaying the live feed, system status, and an event log.

## Tech Stack
- **Framework:** Vue 3 + TypeScript
- **Build Tool:** Vite
- **Styling:** Tailwind CSS v4
- **State Management:** Vue Reactivity API (`ref`, `reactive`)

## Project Structure
- `src/agents/MotionDetector.ts`: Contains the logic for comparing video frames.
- `src/components/WebcamFeed.vue`: Handles webcam access, canvas processing, and UI rendering.
- `src/App.vue`: Main application layout and event aggregation.

## Setup & Running
1.  **Install Dependencies:**
    ```bash
    npm install
    ```
2.  **Start Development Server:**
    ```bash
    npm run dev
    ```
3.  **Build for Production:**
    ```bash
    npm run build
    ```