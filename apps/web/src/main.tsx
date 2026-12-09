import { StrictMode } from "react";
import { ClerkProvider } from "@clerk/react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { publicDemo } from "./providers/board-auth";
import App from "./App.tsx";

const publishableKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;

if (!publicDemo && !publishableKey) {
  throw new Error("VITE_CLERK_PUBLISHABLE_KEY is not configured.");
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {publicDemo ? (
      <App />
    ) : (
      <ClerkProvider publishableKey={publishableKey}>
        <App />
      </ClerkProvider>
    )}
  </StrictMode>
);
