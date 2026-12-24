import { createRoot } from "react-dom/client";
import "@fontsource-variable/schibsted-grotesk";
import "../src/app/globals.css";
import { App } from "../src/components/App";
createRoot(document.getElementById("root")!).render(<App />);
