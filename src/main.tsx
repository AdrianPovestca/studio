import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles.css";

import { initializeStudioLibrary } from "./audio/StudioLibrary";

async function startStudio(): Promise<void> {
  try {
    const report = await initializeStudioLibrary();

    console.info("Studio library migration:", report);
  } catch (error) {
    console.error(
      "Studio library migration could not complete:",
      error
    );
  }

  const rootElement = document.getElementById("root");

  if (!rootElement) {
    throw new Error("Studio root element was not found.");
  }

  ReactDOM.createRoot(rootElement).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}

void startStudio();