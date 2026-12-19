import React from "react";
import ReactDOM from "react-dom/client";

import AuthGate from "./components/AuthGate";
import "./styles.css";

const rootElement = document.getElementById("root");

if (!rootElement) {
  throw new Error("Studio root element was not found.");
}

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    <AuthGate />
  </React.StrictMode>
);