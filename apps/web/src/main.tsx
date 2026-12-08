import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "@fontsource-variable/newsreader";
import "./app.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { start } from "./session.ts";

const root = createRoot(document.getElementById("root")!);
const started = await start();
root.render(
  <StrictMode>
    <App start={started} />
  </StrictMode>,
);
