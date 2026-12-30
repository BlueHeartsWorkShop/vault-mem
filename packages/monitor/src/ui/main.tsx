import React from "react";
import { createRoot } from "react-dom/client";
import "./host-bridge.css";
import { VaultMemApp } from "./App.js";

const container = document.getElementById("root");
if (container) {
  createRoot(container).render(
    <React.StrictMode>
      <VaultMemApp />
    </React.StrictMode>,
  );
}
