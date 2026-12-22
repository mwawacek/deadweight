import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app.tsx";
import { pickLanguage } from "./i18n/language.ts";
import { LocaleProvider } from "./i18n/locale.tsx";
import "./styles/fonts.css";
import "./styles/app.css";

const root = document.getElementById("root");
if (!root) throw new Error("The page has no root element");

document.documentElement.lang = pickLanguage(navigator.language);

createRoot(root).render(
  <StrictMode>
    <LocaleProvider tag={navigator.language}>
      <App />
    </LocaleProvider>
  </StrictMode>,
);
